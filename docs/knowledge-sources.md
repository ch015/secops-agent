# RAG 원본 소스 등록과 수집

범위: 이 문서는 소스 라이브러리(`packages/agent-knowledge/sources`)와 `knowledge:sources` CLI의 구현 계약이다. 이 저장소는 운영 검색 서버나 색인을 제공하지 않으며 기본 패키지는 RAG 도구를 등록하지 않는다.

2026-11-09. `connection → source → collection` 등록, 제한된 원본 수집, 출처·권한 메타데이터, v2 조회 계약을 제공한다. 수집 명령은 에이전트의 모델 도구와 분리되어 있으며 등록한 원본에 읽기 요청만 보낸다.

## 현재 제공 범위

| 구성 | 제공 기능 | 남은 범위 |
|---|---|---|
| 소스 등록부 | tenant·컬렉션·소스 참조 검증, 설정 고정, 범위 축소 | 관리 UI·자동 스케줄러 |
| Confluence Cloud | 명시한 페이지 ID 또는 공간 ID의 current 페이지 수집, v2 cursor 페이지 처리, ADF 텍스트 추출 | Data Center, 하위 페이지 트리 선택, 첨부/OCR, 사용자별 원본 권한 API 연결 |
| 공통 문서 피드 | DB·Jira·Notion·파일 등에서 정규화한 문서를 고정 HTTP 계약으로 수집 | 플랫폼별 exporter·DB 드라이버·임의 SQL 실행 |
| 출처·조회 v2 | sourceId·원본 ID·개정·스냅샷, URL 없는 자료, 소스 필터·원문 조회 대조 | 운영 검색기·임베딩·HTTP 검색 서버 |
| 권한·동기화 | 현재 권한 검사 callback, 부분 실패 구분, 완전한 수집 뒤 누락 자료 철회 계산 | 실제 권한 resolver, 색인에 대한 트랜잭션 반영 |

Jira·DB를 직접 호출하는 전용 커넥터가 있다고 해석하지 않는다. 이들은 조직의 exporter가 `document-feed` 프로토콜을 구현하면 연결할 수 있다. DB의 문서 본문·정책·사례를 대상으로 하며 현재 자산 상태 등의 정형 실시간 조회는 별도 계약이다.

## 설정과 실행

실행 가능한 형식은 루트의 [설정 예시](../knowledge.sources.example.yaml)에 있다. `connections`에는 주소와 환경 변수 이름만, `sources`에는 connector·원본 범위·권한 정책 참조를, `collections`에는 소스 목록을 둔다. 소스와 collection의 tenant가 다르거나 알 수 없는 소스를 참조하면 거부한다.

```sh
# 네트워크와 자격 증명 없이 등록 형식을 검증한다.
npm run knowledge:sources -- validate --config knowledge.sources.example.yaml

# 주소/ID/인증을 구성한 다음, 운영자가 명시적으로 실행한다.
npm run knowledge:sources -- collect --config knowledge.sources.example.yaml \
  --source security-wiki --output out/knowledge/security-wiki-001.json \
  --max-documents 500 --max-requests 50 --timeout-ms 60000
```

원본 설정은 RAG 서비스 또는 수집 작업이 소유한다. 에이전트 쪽 조회 설정([v1 계약](knowledge-contract-v1.md))에는 이 원본 자격 증명을 넣지 않고 검색 서비스 연결과 허용 collection만 둔다. source 목록을 바꾸면 새 수집을 실행한다. 진행 중인 수집의 설정은 바뀌지 않는다.

Confluence 연결의 base URL은 `https://<site>/wiki/api/v2/` 또는 해당 API를 제공하는 승인된 프록시다. `pageIds`와 `spaceIds` 중 하나만 지정한다. 일반 URL이나 JQL/SQL을 모델 입력으로 받아 실행하지 않는다. 인증은 `bearerTokenEnv` 또는 `headersEnv.Authorization`으로 제공하며 OAuth 발급·갱신은 외부 책임이다. 직접 REST API 인증과 pagination은 [Atlassian 공식 안내](https://developer.atlassian.com/cloud/confluence/rest/v2/intro/), 페이지 필드는 [Page API](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/)를 기준으로 구현했다.

## 문서 피드 계약

DB·Jira 등 exporter는 등록한 base URL 아래 다음 읽기 endpoint를 제공한다. 데이터셋 이름은 운영자 설정이며 실제 DB 뷰·프로젝트 필터 등은 exporter가 해석하고 강제한다.

```text
GET /v1/documents?sourceId=policy-database&tenantId=example-tenant
                  &dataset=approved-policy-view&limit=25&cursor=<선택>
```

응답은 `{sourceId, tenantId, documents, nextCursor}`이며 마지막 cursor는 `null`이다. `documents`의 형식은 `sources/contract.ts`의 `SourceDocumentSchema`다.

```json
{
  "tenantId": "example-tenant",
  "source": {"sourceId": "policy-database", "kind": "database", "resourceId": "policy:42", "revision": "7"},
  "title": "권한 관리 정책",
  "text": "정규화한 원문 본문",
  "contentHash": "<text UTF-8 SHA-256 소문자 64자리>",
  "updatedAt": "2026-11-09T00:00:00Z",
  "access": {"policyRef": "policy-row-access", "resourceId": "policy:42"},
  "extraction": {"complete": true, "limitations": []}
}
```

예시 해시는 실제 값으로 치환한다. 브라우저 원문 주소가 있으면 `sourceUri`에 비밀값 없는 HTTPS 주소를 추가한다. DB record·파일은 주소 없이 native reference로 식별할 수 있다. tenant·source·정책 참조·원본 ID·본문 해시는 수집 시 검증한다. extractor가 모든 내용을 보존하지 못하면 `complete:false`와 limitations를 함께 제공한다. Confluence의 지원하지 않는 rich content도 이렇게 표시하며 외부 매크로·링크를 실행하지 않는다.

## 색인 반영과 권한

`collectSource`는 기본 1,000문서·100회·60초·10MB 이내에서 전체 스냅샷을 수집한다. 출력은 `complete/partial/failed`와 요청 수·시각을 가진다. 파일은 0600 권한으로 새로 생성하며 기존 파일을 덮어쓰지 않는다. 실패 원문·연결 비밀값을 상태 오류에 넣지 않는다.

`reconcileSource(previous, next)`는 같은 소스·연결/설정 binding의 complete 스냅샷에 대해서만 upserts와 `withdrawnResourceIds`를 계산한다. partial/failed 스캔으로 기존 자료를 삭제하지 않는다. 철회는 원본 삭제뿐 아니라 서비스 계정의 가시성 상실일 수도 있으므로 원본이 삭제됐다고 단정하지 않는다. binding이 바뀌면 새로운 partition을 구성하고 별도로 교체해야 한다. 이 함수는 DB나 색인을 직접 변경하지 않는다.

complete는 전체 pagination이 끝났다는 뜻이며 여러 요청에 걸친 원본 전체의 원자적 시점 일관성을 보장하지 않는다. 문서별 개정과 수집 시작/종료 시각을 보존한다.

수집 계정이 볼 수 있었다는 사실은 최종 사용자의 권한을 의미하지 않는다. 서비스는 검색 후보를 순위화하기 전, get·캐시 반환 전에 `authorizeSourceDocument`를 사용하고 실제 `SourceAuthorization.canRead` 구현으로 현재 사용자·workspace·tenant의 원본 resource 접근을 확인해야 한다. resolver가 없거나 실패하면 허용하지 않는다. `access.policyRef`는 정책 조회 키이며 권한 부여 목록이 아니다.

권한 callback에는 원본 revision도 전달한다. 삭제·비공개 전환·과거 판본 접근 제한을 현재 원본 정책에 맞게 판단해야 한다.

부분 동기화 상태·오래된 권한 메타데이터를 정상 최신 상태로 바꾸지 않는다. 서비스가 최신성을 확인할 수 없다면 partial/unavailable을 반환해야 한다. 원본 권한 회수와 이미 저장된 조사 기록의 보관 정책은 구분한다.

## 에이전트 조회 v2

기존 v1 wire 형식을 유지하며 조회 설정의 `apiVersion: 2`에서만 `/v2/knowledge/search`와 `/v2/knowledge/get`을 사용한다. 서버를 먼저 v2에 맞춰야 하며 자동 downgrade하지 않는다.

```yaml
knowledge:
  connection: knowledge
  collections: [security-reference]
  apiVersion: 2
```

- search는 선택 `sourceIds`로 collection 안의 소스를 좁힌다. 서버는 등록부의 `resolve`로 collection/source 관계를 검사해야 한다.
- get은 기존 4개 식별자에 `sourceId`를 추가한다. 도메인 guard는 인용한 선행 결과의 sourceId까지 정확히 일치하도록 요구할 수 있다.
- passage는 `source: {sourceId, kind, resourceId, revision}`을 필수로 반환하며 `sourceUri`는 선택이다. 클라이언트는 요청 source 필터와 get sourceId를 대조한다.
- `sourcePassage`는 원문 텍스트의 명시한 UTF-16 범위를 발췌하고 식별자·해시를 생성한다. 정책의 적용일은 문서 수정일로 추정하지 않으며 확인한 유효기간을 호출자가 전달해야 한다. 반환한 extraction limitations를 응답의 partial 상태와 limitations에 반영해야 한다.

출처 검증은 문서가 사건 발생을 입증한다는 뜻이 아니다. 도메인 패키지는 계속 reference로만 취급하고 기존 실행 한도와 재개 제한을 유지한다.

## 검증

```sh
npm run typecheck
npm run knowledge:sources -- validate --config knowledge.sources.example.yaml
```

타입 검사와 네트워크 없는 등록 형식 검증만 이 저장소에서 바로 실행할 수 있다. 소스 라이브러리 전용 테스트는 남아 있지 않으므로 Confluence 범위/pagination/추출, 피드 식별자, ACL·권한 회수, 부분 실패·삭제 대조는 연동하는 쪽에서 fixture로 검증해야 한다. 실제 Confluence 계정·Jira·DB·검색 서비스·유료 모델은 호출하지 않는다.
