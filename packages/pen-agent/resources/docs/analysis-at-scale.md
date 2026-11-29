# 규모별 분석과 복구

분석의 실행 상태와 결과의 확정 상태를 분리한다. 일부 파일·도구·분석 단위의 실패는 해당 범위의 후속 작업으로 남기고, 다른 독립 작업은 계속한다. 미완료 결과를 완료나 안전 판정으로 바꾸지는 않는다.

## 모듈별 책임

| 책임 | 구현 |
| --- | --- |
| workspace 소스 범위·해시·LOC | `lib/ch015/source-manifest.js` |
| 저장소별 경로·Git 출처·내용 스냅샷 | `lib/ch015/repository-inventory.js` |
| 커버리지 집합·중복·누락 검사 | `lib/ch015/coverage-scope.js` |
| 스캐너 파일 경계·명령 인자 배치 | `lib/ch015/source-scope.js` |
| 분할·완결성·반복 패턴 진단 | `lib/ch015/coverage-gate.js` |
| 배치 정책 / 실제 생성 대기 | `lib/ch015/batch-policy.js` / `scripts/install/native-broker.cjs` |
| 파일별 파싱·구조 추출 오류 격리 | `lib/ch015/ast/batch-scan.js` |
| AST 출력 경로 보호·저장 복구 | `lib/ch015/ast/context-output.js` |
| 단계별 오류 기록 / 실행·재개 | `harness/exec/phase-recovery.js` / `harness/exec/runner.js` |
| 소스 출처 표기 / 부분 결과 저장 | `lib/ch015/source-provenance.js` / `lib/ch015/interim-status.js` |

검사 함수는 누락을 보고한다. 실행 계층은 후속 작업과 계속 실행 여부를 결정한다. 각 모듈에 같은 재시도·상태 변경 로직을 복제하지 않는다.

## 소규모와 대규모

모든 새 실행은 기본 결정론 스캔으로 파일 역할과 유효 분석 분량을 기록한 뒤 에이전트 수를 정한다. 전체 인벤토리와 점검 범위는 유지한다. 잠금파일·문서·테스트의 분량 계산과 임계값은 [Scanner contract](scanner-contract.md#default-workload-scan)를 따른다. 모델 Scanner를 통한 단위 분해는 대규모일 때 추가한다. 대규모 Tier 1은 완료된 작업까지 누적하여 16회에서 막지 않는다. 기본 동시 배치는 4개이며 `agent-plan init --max-concurrent-agents N`으로 지정할 수 있다. 예산은 작업 수와 별도로 집계한다.

broker의 `WAITING_FOR_BATCH`는 실패가 아니다. 이미 실행한 작업의 결과를 수집하고 같은 요청을 다시 dispatch한다. 결과가 기록되거나 미시작 예약을 취소하면 슬롯이 반환된다. 손상된 다른 요청은 queue에서 `UNAVAILABLE`로 표시되며 정상 요청은 계속 확인할 수 있다.

coverage는 manifest의 전체 파일 집합을 audit 또는 명시적 제외 범위와 대조한다. 빈 목록, 미배정 파일, 중복 ID/경로, 겹치는 범위, 잘못된 검사 수치는 부분 결과와 후속 작업을 만든다. 같은 경로를 여러 번 기록해 필수 분할 수를 채울 수 없다. 검사 도구 오류는 매치 0건으로 숨기지 않는다.
경로 기반 분할의 요구 수는 실제 소스 파일 수를 넘지 않는다. 단일 대형 파일은
억지로 중복 audit 유닛을 만들지 않고, `source-tool.cjs read`의 `next_start`를
따라 청크로 읽어 미검토 줄 범위를 기록한다. 파일 수 커버리지는 줄 전체 검토의 증명이 아니다.

`files_examined`는 여전히 분석자가 기록한 수치다. 이를 파일별 의미 이해의 증명으로 해석하지 않는다. 진단 보고서의 완료 판정과 실제 검토 증거는 함께 확인해야 한다.

## 멀티 레포 범위

독립 checkout들의 **공통 workspace 루트**를 target으로 바인딩한다. Git 저장소 경계는 자동 식별하며, 원하는 저장소 목록만 포함할 수 있다.

```sh
node hooks/agent-plan-gate.js init \
  --target /workspace \
  --engagement-dir /home/user/.pentester/workspace/<run>/engagement \
  --repositories frontend,backend

node lib/ch015/ast/context-builder.js /workspace --repositories frontend,backend
```

위 명령은 범위 수집·계획·AST 실행 예시이며 모델 에이전트를 직접 생성하지 않는다. 설치형 실행에서는 기존 native helper를 통해 같은 옵션을 전달한다. 새 engagement에서만 init하고 기존 진단의 상태를 초기화하지 않는다. AST를 먼저 수행하는 흐름은 두 명령에 동일한 저장소 목록을 사용한다.

manifest의 `repositories[]`에는 저장소별 경로, HEAD, 브랜치, 파일 목록, 내용 스냅샷을 기록한다. Git 정보가 없는 소스는 내용 해시로 추적한다. 증거 경로는 `frontend/src/api.js`처럼 workspace 기준으로 유지하므로 다른 레포의 동명 파일과 구분된다. `publish`는 저장소별 출처를 보고서에 자동 추가한다.

요청한 저장소가 없거나 디렉터리가 아니거나 심볼릭 링크·제외 정책으로 수집할 수 없으면 `source_errors`에 남기고 `inventory_complete: false`로 표시한다. 접근 가능한 다른 저장소는 계속 분석한다. AST의 `follow_up.source_errors`와 coverage의 `SOURCE_INVENTORY_INCOMPLETE`가 누락 범위를 이어받는다.

Semgrep과 반복 패턴 검사는 선택된 소스 파일을 명시적으로 전달받는다. engagement 산출물과 범위 밖 checkout을 재귀 검색하지 않는다. 명령은 파일 수·인자 길이에 따라 배치로 나누며 전체 파일 수에 상한을 추가하지 않는다. 반복 패턴 분류의 축약 경로는 manifest에서 유일한 파일로 해소될 때만 인정한다. 여러 저장소의 동명 파일과 일치하면 `AMBIGUOUS_SOURCE_REFERENCE`로 남긴다.

원격 저장소 clone·인증·자동 동기화 기능은 포함하지 않는다. workspace 밖 경로와 symlink로 분석 범위를 확장하지 않는다. HTTP/gRPC/이벤트로 연결되는 저장소 간 신뢰 관계는 코드·구성·배포 근거를 바탕으로 Lead/Verifier가 분석하며, 저장소 목록만으로 실제 연결이 입증되지는 않는다.

## AST와 단계 실패

AST는 기본 500개 단위로 진행하면서 전체 지원 파일을 분석한다. 네이티브 구문 트리는 파일 처리 후 해제하고, 필요한 코드 발췌는 파싱 당시 해시와 재대조하여 읽는다. 배치의 그래프를 합친 뒤 import를 다시 연결한다. 파일 파싱/구조 추출 오류가 다음 파일을 막지 않는다.

명시적인 `maxFiles`는 선택적 전체 파일 예산이다. 보류·미지원·실패 파일과 탐색 한도는 결과의 `status`, `follow_up`, 저장된 AST 진단에 남는다. 기본 `fallbackToLlm=true`로 미처리 범위를 LLM 보완 분석에 넘긴다. CLI 종료 코드 0은 전체 AST 성공의 증명이 아니므로 반드시 `ok`와 `status`를 확인한다.

runner는 pending/error 단계 이후에도 나머지 단계의 산출물을 수집하고 계산 가능한 작업을 수행한다. 후크·체크포인트 오류도 기록한다. 재개 시 가장 먼저 미완료인 단계부터 다시 처리하여 뒤의 결과를 중복 집계하지 않는다. runner는 모델을 생성하지 않으며, Lead가 미완료 모델 작업을 이어 실행한다.

잘못된 finding 항목은 원문·위치와 함께 `rejected_findings`로 보존하고 유효 후보를 계속 집계한다. 최종 점수 계산 실패는 점수 null과 partial로 표시하며 결과 저장을 시도한다. 저장 자체가 실패해도 계산한 결과를 반환하고 완료로 표시하지 않는다. 같은 실행의 손상된 체크포인트는 `checkpoints/rejected-*.yaml`에 보존한 뒤 이전 유효 상태 또는 현재 산출물로 재구성한다. 다른 실행의 출처를 현재 증거로 재사용하지 않는다.

AST 출력은 외부 실행의 `engagement/state.db`에 저장한다. 링크와 실행 경계를 검사하고 완성된 페이지 세대만 게시한다. DB 오류는 복구 기록에 남기며 타겟 내부로 fallback하지 않는다. [저장소 사용법](analysis-storage.md)을 따른다. 소비자는 반환된 경로를 사용한다. 안전하게 저장할 경로가 없으면 `output_saved: false` 및 메모리에 계산한 `context`를 반환해 실행 계층이 결과를 보존할 수 있게 한다. `follow_up.output_errors`에 저장 문제를 남기며 다른 분석은 계속한다.

## 부분 결과와 완료

최종 검사가 미완료이거나 일시적으로 불가능하면 canonical `publish`는 예외로 전체 흐름을 끊는 대신 `PARTIAL`, `continue_analysis: true`, 미완료 목록과 저장 파일 경로를 반환한다. 전체 세부 정보는 interim 파일에 보존하고 응답 목록은 길이를 제한한다. 기존 유효한 분석 산출물은 유지된다. 이를 받은 Lead는 가능한 후속 작업을 계속하며, 동일한 미완료 초안을 반복 발행하지 않는다.

권한 거절이나 비용 한도는 해당 작업을 보류하는 실제 제약이다. 권한을 우회하거나 같은 실패를 무한 재시도하지 않는다. 허용된 독립 작업과 기존 결과 정리까지 수행하고, 완료할 수 없었던 범위를 정확히 남긴다. 프로세스 강제 종료나 저장 장치 장애까지 실행 지속을 보장하는 것은 아니다.

## 검증 범위

회귀 테스트는 20개 검증 단위, 502개 AST 파일과 배치 사이 import, 누락·중복 커버리지, 다중 Git 출처, 범위 선택, 오류 후 후속 단계 실행 및 재개, 배치 대기/해제, 부분 발행을 포함한다. 실제 모델의 탐지 재현율이나 모든 언어의 의미 분석 품질을 보장하는 테스트는 아니다.

추가 회귀 검사는 null finding과 최종 저장 실패, 손상된 최신 체크포인트의 이전 상태 복구, AST 디렉터리·파일 링크 보호와 대체 저장, 누락 저장소, 범위 밖 스캐너 결과, 모호한 파일 경로, 명령 배치 실패 후 계속 실행을 포함한다. 테스트는 `harness/exec/runner.test.js`, `lib/ch015/test/scope-recovery.test.js`, `lib/ch015/ast/test/scope-output.test.js`에 있다.
