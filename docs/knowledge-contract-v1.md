# Data RAG 읽기 연동 v1

원본 소스 등록·Confluence/문서 피드 수집·출처 식별을 확장한 [소스 및 v2 계약](knowledge-sources.md)도 제공한다. 아래는 호환성을 유지하는 v1 wire 계약이다.

2026-11-09. 공통 계약과 클라이언트 도구를 구현하고 로컬 fixture로 검증했다. 실제 RAG API를 확인하지 못했으므로 아래 경로는 이번에 정의한 계약이다. 실제 검색 서비스·모델·네트워크·운영 ACL은 미검증이다.

현재 이 저장소의 기본 패키지(`dev-agents`, `pen-agent`)는 이 도구를 등록하지 않는다. `packages/agent-knowledge`는 도메인 패키지가 역할 전용 도구로 감싸 사용하는 라이브러리다.

## 책임과 구조

| 계층 | 책임 | 구현 |
|---|---|---|
| Host | 인증된 caller 전달, 연결 승인·인증·TLS, 하위 작업 범위 상속 | `agent-host/service.ts`, `host.ts`, `connectors/domain-http.ts` |
| 공통 패키지 | 입력·응답 검증, 범위·출처·버전 대조, 시간·본문 한도 | `packages/agent-knowledge/contract.ts`, `tools.ts` |
| 도메인 패키지 | 조회 이유·관측 근거 연결, reference 기록, 판단 제한 | `AgentPlugin.extensions`의 역할 전용 도구·guard |
| RAG 서비스 | 서비스 인증, 현재 문서 ACL, 검색·재순위·원문 조회, 수집·OCR·색인·원본 보관 | 외부 구현 필요 |

공통 패키지는 특정 도메인의 신호나 판정 체계를 알지 못한다. 도메인은 `createKnowledgeTools(settings, tenantId, transport)`를 사용하고 자기 역할 정책으로 감싼다. 새 모델 루프·벡터 DB·증거 원장은 만들지 않는다.

## 연결 설정

호스트 JSON의 `connections`에 검색 서비스 연결을 승인하고, 도메인 패키지가 `createKnowledgeTools`에 아래 설정과 tenant를 전달한다. 예시 주소·tenant·컬렉션을 교체하고 토큰은 환경 변수로 제공한다.

```json
{
  "connections": {
    "knowledge": {
      "kind": "http",
      "url": "https://rag.example.invalid/",
      "bearerTokenEnv": "RAG_SERVICE_TOKEN"
    }
  }
}
```

```json
{ "connection": "knowledge", "collections": ["security-policies"], "apiVersion": 1, "timeoutMs": 8000 }
```

기본 비활성이다. workspace의 `approvedConnections`와 principal의 허용 도구에 해당 연결 및 `knowledge_search`, `knowledge_get`을 포함한다. 설정 변경은 호스트 재시작과 새 context가 필요하다. 공통 패키지 코드도 catalog fingerprint에 포함한다.

v1은 인증된 service 호출용이다. 도구는 `requiresCaller`이므로 인증된 caller가 없는 일반 CLI 실행에서는 모델 호출 전에 거부된다. `createHost`를 직접 사용하는 신뢰한 어댑터는 검증한 `{principalId, workspaceId}`만 `HostRunOptions.caller`에 전달한다. 이를 사용자 JSON에서 복사하면 안 된다.

## 인증·권한

1. 고정 endpoint에 전용 service bearer로 인증한다. loopback fixture 외에는 HTTPS가 필수다. 같은 연결을 일반 HTTP 도구나 다른 도메인 도구로 노출할 수 없다. 최종 사용자 토큰을 다른 audience에 전달하지 않는다.
2. `scope`는 **인증된 Host의 주장**이며 그 자체가 인증 수단은 아니다. RAG는 bearer를 검증하고 그 Host가 주장할 수 있는 tenant/workspace/principal 범위를 제한해야 한다. 일반 클라이언트의 임의 scope를 신뢰하면 안 된다.
3. RAG는 `(service identity, principalId, workspaceId, tenantId)`로 현재 권한을 해석한다. Host의 컬렉션 allowlist는 상한이며 문서 읽기 권한을 부여하지 않는다.
4. ACL을 검색 후보·재순위 입력·원문 조회·서비스 캐시 반환 전에 적용한다. 불허 문서의 내용·개수·존재를 노출하지 않는다. 원문 ID를 알아도 ACL을 검사하며 불허 조회는 403 또는 존재를 숨기는 404로 처리한다.
5. 클라이언트의 scope 전달·응답 대조·캐시 우회는 구현했다. 실제 서비스의 인증/ACL 강제는 fixture 검증으로 입증되지 않으며 운영 인수 조건이다.

## 요청

`POST /v1/knowledge/search`, `POST /v1/knowledge/get`. Base URL에 접두 경로가 있으면 그 아래 상대 경로를 사용한다. 리디렉션은 거부한다.

```json
{
  "version": 1,
  "requestId": "b2bc7aad-e586-45ab-8d03-67252837f985",
  "scope": {
    "tenantId": "example-tenant",
    "principalId": "alice",
    "workspaceId": "example-workspace",
    "collections": ["security-policies"]
  },
  "input": {"query": "접근권한 정기 검토", "limit": 3}
}
```

| 도구 | 모델 입력 | 규칙 |
|---|---|---|
| `knowledge_search` | `query`, 선택 `collections/asOf/docType/limit` | query 최대 1,000자, limit 기본 3·최대 5, asOf는 offset 있는 ISO 날짜시각. 생략 시 서비스가 현행판 선택 |
| `knowledge_get` | `collection/documentId/passageId/snapshotId` | 도메인 guard는 인용한 선행 조회에서 관측한 정확한 4개 값만 허용할 수 있음 |

tenant·caller·credential·endpoint는 모델 인자로 받지 않는다. 도메인 래퍼가 `reason/evidenceIds` 같은 필드를 추가할 수 있으나 서비스에는 보내지 않는다. docType 필터와 문서 적용 범위의 의미적 정확성은 실제 서비스·업무 평가 대상이다.

## 응답

기계 검증의 기준은 `KnowledgeResponseSchema`다. 요청의 `version/requestId/scope`와 아래 필드를 반환한다. 클라이언트는 requestId와 scope 전체를 대조하고 모델 결과에서 scope를 제거한다.

| 필드 | 계약 |
|---|---|
| `status` | `ok/no_results/partial/unavailable` |
| `retrievedAt` | 조회 시각, offset 있는 ISO 날짜시각 |
| `asOf` | 요청에 있을 때 동일 값을 반환 |
| `freshness` | `current/stale/unknown` |
| `passages` | 최대 5개. get은 최대 1개 |
| `limitations` | 최대 8개, 각 300자. partial/unavailable에서는 필수 |

각 passage는 `collection/documentId/passageId/snapshotId`, `title`, 비밀값 없는 HTTPS `sourceUri`, 조항·페이지 등 `location`, 원문 발췌 `text`, 소문자 64자리 `contentHash`, `sourceUpdatedAt`, `validFrom`, `validTo`를 제공한다. validTo는 null일 수 있다. 같은 passage/snapshot에는 동일한 발췌·출처를 반환한다.

`contentHash`는 **반환한 text의 UTF-8 바이트 SHA-256**이다. 원본 PDF 전체 해시나 문서 진위를 증명하지 않는다. 원본 파일·전체 해시·추출 품질은 RAG가 관리한다. asOf가 있으면 `validFrom <= asOf < validTo`를 검사한다. 이는 유효기간 검증이며 당시 수집돼 있었는지까지 보장하는 이중 시간축 조회는 아니다. sourceUri를 자동으로 열거나 get에서 주변 절·예외를 자동 확장하지 않는다.

| 상태 | 처리 |
|---|---|
| `ok` | 1개 이상 passage. freshness·limitations도 반영 |
| `no_results` | 승인 범위의 정상 완료·0건. freshness=current, limitations 없음. 사건 부재의 증거가 아님 |
| `partial` | 일부 실패·범위 누락. limitations 필수, 부분 근거 |
| `unavailable` | 빈 passages, limitations 필수. 도구 오류이며 검색 0건으로 바꾸지 않음 |

stale·unknown·limitations가 있으면 부분 근거로 표시한다. HTTP 오류, 잘못된 scope/ID/hash/스키마는 사용할 수 없는 근거다. 서비스가 주장한 최신성의 진실성은 실제 색인 운영 검증이 필요하다.

## 실행·문맥·보관

- 조회 기본 8초·최대 10초, HTTP 최대 1,000,000바이트, passage 각 1,500자, 모델 전달 JSON 최대 14,000자. 초과 결과를 잘라 완전한 원문으로 취급하지 않는다.
- 기존 실행·도구·동시성·토큰 한도를 공유한다. 자동 재시도와 클라이언트 검색 캐시는 없다. 반복 조회도 서비스의 현재 ACL을 검사한다.
- 조회 결과를 다시 모델에 전달하기 전에 현재 ACL을 재검사해야 하므로, 조회 이력이 있는 대화의 재개를 거부할지는 도메인 guard가 결정한다. 과거 문서의 대화를 복원하는 기능은 없어 새 작업에서 재조회해야 한다.
- 비공개 조회 도구가 있는 역할에 위임한 부모 대화도 이후 prompt에서 재개를 거부한다. 부모에 남은 하위 결과를 모델에 다시 전달하지 않기 위한 보수적인 제한이며 새 context가 필요하다. 역할이 실제 RAG를 호출하지 않았더라도 이 제한을 적용한다.
- 기존 결과·transcript는 조회 당시의 감사 자료다. 문서 권한 회수가 과거 자료를 자동 삭제하거나 이미 전달한 내용을 회수하지 않는다. 호스트 context 소유권 검사와 보관 정책이 적용된다. 권한 회수와 감사 기록 열람까지 연동하려면 별도 수명주기 설계가 필요하다.
- 문서는 `reference`로 기록하며 문서 지시를 역할 권한으로 승격하지 않는다. 문서만으로 정상/침해를 확정하는 것은 구조 검사로 차단한다. 인용의 의미적 정확성이나 실제 모델의 인젝션 내성까지 보장하는 검사는 아니다.

## 검증과 다음 단계

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
```

계약 스키마와 클라이언트 대조 로직은 타입 검사로 확인한다. 이 저장소에는 RAG 전용 테스트가 남아 있지 않으며, 도구를 등록하는 도메인 패키지가 fetch 경계의 메모리 내 fixture로 범위 위조·응답 scope/판본/해시/시간 불일치·실패/빈 결과·취소/한도를 검증해야 한다. 실제 네트워크·TLS·검색기·모델·RAG ACL은 fixture로 대체되지 않는다.

다음 연결에는 RAG 저장소/API 명세, endpoint, 서비스 인증 방식, principal/workspace/tenant 매핑, 허용 컬렉션이 필요하다. 실제 API가 다르면 서비스 어댑터에서 변환한다. v1 자체에는 수집기·CVE 조회·문맥 확장·자동 상태 변경을 포함하지 않는다. 이후 추가한 제한된 수집 기능은 [소스/v2 계약](knowledge-sources.md)에 있다.
