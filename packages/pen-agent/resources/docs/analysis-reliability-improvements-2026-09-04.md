# 분석 신뢰성과 AI 검증 지원 개선 — 2026-09-04

## 후속: 런타임 상태 계약 수정

현재 평가에서 재현한 정상 흐름 차단과 검증 수준 혼동을 수정했다.

- PreToolUse에 verify group 전달을 연결하고, 차단된 읽기와 실제 봉인 내용 노출을 구분했다.
- 기본 정책으로 현재 소스에서 재생성한 manifest와 일치하는 개별 Read만 중립 예외로 허용한다.
  추가 분석 필드·스테일 소스·심링크·임의 resume 파일·engagement 검색에는 봉인을 유지한다.
- Pentest 계획 존재를 실행으로 간주하지 않는다. 동적 주장/TESTED_VULNERABLE에 연결된 후보만
  artifact를 요구하며, 다른 정적 확정 후보에 일괄 적용하지 않는다.
- PoC 게이트는 bindingMatched/binding_matched와 검사 시각만 기록한다. verifiedAt을 발급하지 않고
  verified/execution_verified는 false다. 실제 실행·성공의 독립 인증 기능을 추가한 것은 아니다.
- 명시적 완료·0건 사유·미검증 조건 없음·현재 완전한 manifest 해시가 있는 빈 ledger를 허용한다.
  복수 그룹은 모든 ledger의 완료 계약이 일치해야 하며 부분 완료/미선언은 차단한다.
- 손상 ledger/plan/classification과 게이트 자체 오류는 기본 설정에서도 발행을 차단한다.
- Self-Verify의 호출자 미관찰/경로 미확정 판정, CROWN_JEWEL 검토 커버리지,
  라이브 효과 관측·표본 검사 표기와 스킬/에이전트/템플릿/운영 문서를 동기화했다.

검증: 신규 `hooks/test/runtime-contracts.test.js` **23/23**, 전체 오프라인 `npm test` exit 0.
Node **791/791** (MCP 69, hooks 246, runner 27, lib 310, AST 128, behavior 5, eval-integrity 6).
임시 Claude/Codex 설치·재설치·분리 참조 동기화와 보조 self-test도 통과했다.
문서 검사 53개/상대 링크 154개 오류 0, VA/Verifier/Pentest 스킬 기본 검사 및 `git diff --check` 통과.
전체 로그: `/private/tmp/ch015-runtime-contracts-20260904.iHU6kh/npm-test.log` (로컬 임시 파일).

이 수치는 구현 회귀 결과이며 새로운 LLM 탐지율/기여도/라이브 성능 평가가 아니다.
기존 미커밋 변경을 보존했고 커밋·푸시·글로벌 설치·외부 공격은 수행하지 않았다.
남은 범위: 독립 실행 provenance/네트워크 실행 통제, 실제 LLM 반복 평가, 후보 단위 영속 복구,
소스 기반 Recon 캐시 무효화와 legacy reasoning의 강제 마이그레이션.
운영 계약은 [분석 계약](analysis-contract.md#7-런타임-상태-계약)을 따른다.

## 범위

화이트박스 평가에서 재현한 분석 누락/잘못된 안전 신호를 수정하고,
AI가 확인된 코드와 미확인 조건을 구분하도록 근거 패킷과 후보별 검증 계약을 연결했다.
전체 개선 로드맵 중 1차 구현이다. AST는 여전히 선택 모드이며 LLM 기본 모드는 유지한다.
외부 대상 공격이나 유료 LLM 벤치마크는 수행하지 않았다.

## 구현

| 영역 | 변경 |
| --- | --- |
| 소스 수집 | manifest와 AST가 같은 디렉터리 순회 함수를 사용. src 밖 패키지와 깊은 디렉터리 수집, 중복 제거, CJS 지원. 미지원/상한 초과 파일과 읽기 오류를 산출물에 기록. |
| 경로 예산 | 구조적 흐름과 보안 sink 흐름의 출력 예산 분리. 무관한 호출이 sink 후보 예산을 소진하지 않도록 필터를 상한 전에 적용. 순회는 50,000단계 기본 상한으로 제한하고 도달 시 공개. |
| 경로 정확도 | hop 중복 계산 수정. JS/TS 함수 스코프 기반 변수 추적, 명명된 ESM import alias 연결. 긴 inline HTTP handler의 실제 끝 위치 사용. |
| 안전 판정 | 주변 sanitizer 이름을 근거로 후보를 감점/제거하지 않음. 인자 내부의 sanitizer도 effectiveness=unverified로 기록. confidence는 heuristic_priority이며 실제 취약 확률이 아님. |
| 분석 상태 | syntax recovery는 깨끗한 parse로 집계하지 않되 회복된 코드 근거는 보존. Semgrep 오류/부분 결과/미설치를 complete와 구분. 규칙 실행 개수를 알 수 없으면 null. |
| 소스 버전 | manifest v2에 파일 내용 SHA-256과 읽기 오류 추가. 동일 라인 수의 코드 변경도 해시가 달라짐. 패킷 해시는 parse 시 읽은 동일 bytes에 결합. |
| AI 근거 | evidence_packets에 진입점/중간 호출/sink 코드, 해시, 미확인 조건, sink별 다음 확인 작업, 확정/기각 기준 제공. 패킷별 80줄/12,000자 상한과 잘림 표시. |
| 검증 계약 | 새 ledger 템플릿과 VA/Verifier 지침에 reasoning v1 연결. 주장·파일/라인이 있는 사실·미확인 성립 조건·다음 확인 작업·확정/기각 기준을 구조적으로 검사. 관련 조건이 남은 확정/기각은 report gate가 차단. |

## 호환성과 운영상 변화

- `ast-context.yaml`의 `meta.schema_version` 및 source manifest의 schema version은 2다.
- `buildAstContext().ok`는 complete일 때만 true다. 정상 반환된 partial/failed도 `outputPath`에
  진단 산출물을 남긴다(파일 쓰기 실패 같은 예외는 제외). 실행기는 이를 보존하면서 기존 fail-closed/명시적 LLM fallback 정책을 따른다.
- `analysis_health.status=complete`는 요청된 구조 분석의 완료이며, 취약점 부재를 의미하지 않는다.
  `security_verdict`는 항상 `not_assessed`다.
- 파일 목록과 제외 디렉터리 정책을 산출물에서 확인한다. sourceDirectories는 탐색 우선순위이며
  해당 디렉터리 밖을 모두 제외한다는 의미가 아니다. 테스트 디렉터리도 공통 정책에 따라 수집될 수 있다.
- 새 기본 확장자 목록에는 AST 미지원인 Vue/SQL/YAML도 포함될 수 있다. 이 파일은 unsupported로
  남기므로 추가 분석 없이 전체 완료로 판정하지 않는다. 임의 사용자 정책까지 자동으로 일치시키지는 않는다.
- 일반 흐름/후보 출력 상한에 정확히 도달한 경우도 보수적으로 partial로 표시한다.
- `semgrep: false` API 옵션은 명시적으로 AST-only 실행할 때 사용하며 상태는 disabled로 기록한다.
  테스트는 외부 규칙 저장소와 네트워크에 의존하지 않는다.
- reasoning v1은 새 producer 템플릿에서 사용한다. 과거 ledger에 계약이 없으면 기존 검증으로 처리한다.
  계약 자체는 사실의 의미를 입증하거나 실행을 인증하지 않는다.
- manifest 내용/정책 변경으로 이전 해시와 호환되지 않는다. 새 실행에서는 manifest와 관련 근거를 재생성한다.
  기존 recon cache의 코드 변경 무효화까지 이번 수정에 포함된 것은 아니다.

## 검증 방법

초기 회귀 테스트 11개가 수정 전 모두 실패하는 것을 확인한 뒤 수정했다.
이후 실제 소스에서 시작하는 alias/함수 스코프/긴 핸들러/parse recovery/근거 패킷 테스트,
안전한 상수 인자를 포함한 대조 사례, reasoning 계약의 report gate 연결 테스트를 추가했다.

```sh
node --test lib/ch015/ast/test/security-regressions.test.js
npm run test:ast
npm run test:lib
npm_config_audit=false npm_config_fund=false npm_config_offline=true npm test
```

마지막 명령은 이미 설치된 의존성이 있을 때의 재현 명령이다. 설치 테스트 안의 반복 npm install이
외부 audit/registry 응답을 기다리지 않도록 설정한 것으로, 검증 단계를 생략하지 않는다.
실제 Semgrep smoke 검증은 임시 코드 두 파일과 로컬 규칙 하나만 사용한다.
규칙은 exec 호출 존재를 확인하는 구조적 테스트이며, 반환 건수를 실제 취약점 개수로 해석하지 않는다.

### 이번 실행 결과

- 최종 전체 테스트 명령 exit 0. Node 테스트 **669/669 통과**, 실패/스킵 0.
  MCP 69, hooks 217, runner 27, lib 217, AST 128, behavior 5, eval-integrity 6.
- 신규 테스트 **32개**: AST/수집/manifest/스캐너/근거 패킷 회귀 24개, reasoning 계약 8개.
  최초 수정 전 확인한 11개 실패 사례는 모두 통과로 전환됐다.
- 설치 통합 테스트와 prompt-injection, pass@k, lessons, exact-match, checkout, FAT,
  cite-check, PoC gate, source-reader, coverage의 기존 self-test도 통과했다.
  독립 corpus manifest 29개 검증과 anti-fitting 검사 통과는 탐지율 평가와 구분한다.
- 실제 Semgrep: 임시 소스 2파일, 로컬 구조 규칙 1개, 매칭 2건, 스캐너/AST 상태 complete.
  위험 입력 경로와 상수 입력 경로의 source association이 각각 true/false로 구분됐다.
- 별도 `npm run eval:score`는 exit 2:
  `EVAL_DATASET_INVALID: independent oracle.source and oracle.findings are required`.
  기존 평가 데이터의 한계를 확인했으며 oracle 요건은 완화하지 않았다.
- 최초 일반 npm test는 설치 단계의 네트워크 대기로 중단했고, 최종 성공 결과는 위 오프라인 명령의 결과다.

## 남은 한계와 다음 작업

### 문서·배포 후속 정합화

같은 날짜의 문서 후속 작업에서 한·영 README, 설정/설치/런타임 가이드, 공통 분석·VA·Verifier·
Pentest 지침, 명령과 보고서 템플릿을 [분석 계약](analysis-contract.md)에 맞췄다.
중복된 스키마 설명은 공통 계약으로 연결하고 각 스킬에는 역할별 확인 의무를 남겼다.
Sanitizer 발견 시 일괄 강등, caller 0건의 Dead Code 단정, 자동 AST 폴백,
관찰 카운트의 전수 취약점 수 해석을 수정했다.

평가 문서는 실제 CLI/독립 oracle 요구와 현재 두 lesson의 CANDIDATE 상태를 반영했다.
과거 캠페인 수치는 보존하면서 이번 개선의 실측 결과가 아님을 표시했다.
설치 스크립트의 runtime 문서 allowlist와 동기화 검증을 보완해 설치본에서도 계약을 읽을 수 있게 했다.
사용자의 실제 글로벌 설치본을 갱신하거나 commit/push하지는 않았다.

문서 작업 후 오프라인 전체 테스트를 다시 실행해 exit 0, Node **669/669** 및 설치/보조 검증 통과를
확인했다. 수정된 스킬 4개의 형식 검사, 상대 링크와 계약/설정/README 예제 검증도 수행했다.
검증용 추가 보고서 필드는 작성자 지침이며 새로운 자동 renderer나 의미론적 gate의 구현을 뜻하지 않는다.

### 미구현 항목

1. JS/TS도 block scope, 재할당 kill, 분기 가능성, 동일 이름 함수/메서드, 동적 dispatch,
   default/namespace/CommonJS alias를 완전 해석하지 않는다. 타 언어 데이터 흐름은 동일 수준이 아니다.
2. parameterized SQL과 sink별 실효 방어는 여전히 의미 검증이 필요하다. sanitizer의 자동 안전 인증을
   제거한 것은 안전성 증명의 구현과 다르며, 후보 검토량이 늘어날 수 있다.
3. evidence packet은 제한된 연결 코드 묶음이다. 미들웨어 전체나 모든 보안 정책을 자동으로 구성하지 않는다.
   주석/문자열은 untrusted_source_data이고, 프롬프트 주입을 완전히 방지한다는 보장은 없다.
4. 코드 인용 검증의 의미 정확도, PoC 실행 provenance, 기존 ledger에 대한 강제 마이그레이션,
   coverage 집계와 recon cache 무효화는 별도 작업으로 남는다.
5. 독립 oracle이 없는 기존 eval:score 데이터셋을 정답으로 승격하거나 성공하도록 우회하지 않았다.
   독립 정답/안전 대조군을 마련하고 동일 모델·총예산에서 방법론/문맥/검증자별 반복 비교가 필요하다.
6. 회귀 테스트와 smoke 성공은 구현의 관측된 동작을 입증한다. 실제 LLM 취약점 탐지율 상승이나
   오탐 감소율을 측정한 결과는 아니다.

## 단계별 지침 분리 — 후속 변경

VA·Verifier·OffSec Lead의 상세 지침을 27개 참조로 분리했다.
범위·줄 수·로딩/복구 계약과 남은 제약은 [지침 구조](instruction-layout.md)를 참조한다.
기존 669개 테스트 통과 기록은 앞선 구현 시점의 기록이며 이번 분리의 검증 결과와 구분한다.

### 지침 분리 2차

Pentest·Redteam·Feedback·Recon·Parallel Analysis를 추가 분리했다.
참조는 27개에서 77개로 늘었고 모든 8개 진입점은 260줄 이하다.
단계별 로딩을 적용했으며 탐지율 개선이나 실제 컨텍스트 압축 복구 성능을 측정한 것은 아니다.
결과와 검증 기록은 [지침 구조](instruction-layout.md)를 참조한다.
