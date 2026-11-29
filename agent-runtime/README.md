# 공통 에이전트 런타임

`AgentRuntime`은 기존 위임·기록 상태를 소유합니다. 도메인 조직 구조와 finding/검증/발행 상태를 추가하지 않습니다. `SessionBackend`를 주입받으며 독립 native 실행기를 사용합니다. CLI와 공통 서비스의 신규 실행은 모두 `native-v2`를 사용합니다. 도메인 검증 유무가 기록 형식이나 실행 기능을 결정하지 않습니다.

선택형 역할 확장 `AgentPlugin.extensions`는 역할 전용 도구와 선택적 `SessionGuardFactory`를 제공합니다. guard는 입력·도구 사용·최종 출력의 도메인 검증과 교정 안내를 담당합니다. 예를 들어 근거와 판정 형식을 요구하는 역할이나 도구 없이 입력·출력만 검증하는 역할을 guard로 구성할 수 있습니다. 실행 한도·취소·저널·동시성은 guard와 독립된 공통 루프 정책입니다. 도구만 제공하는 확장도 사용할 수 있으며 별도 모델 루프나 task 원장은 없습니다.

native 세션은 역할과 무관하게 [공통 민감정보 전달 정책](../docs/sensitive-data.md)을 적용합니다. 모델에는 마스킹한 표시 사본을 보내고, 원본 관측·실제 조회 인자는 비공개 저널에 보존합니다. 관측한 AWS 키 ID의 마스킹 값을 조회에 사용할 때만 세션 내부에서 원본 ID를 복원하며 기존 도구 검증·권한을 우회하지 않습니다.

guard 설정·공통 루프 정책·인증 주체·패키지 코드 지문은 대화 binding에 고정합니다. 기존 message/request/tool journal 항목을 유지하고 호스트 소유의 교정·진전 metadata를 추가했습니다. 명시적 재개는 관측·중복 조회·한도를 기록에서 복원하며, guard 대화의 모델 전환/문맥 이전은 아직 지원하지 않습니다.

선택적 `SessionGuard.finalizationInstructions()`와 `correction(error)`는 도구가 닫힌 최종 단계에서만 도메인 출력 형식·교정 안내를 제공합니다. 안내는 8,000자로 제한하고, 교정 횟수는 공통 `maxCorrections`·누적 턴·토큰·시간 안에서만 줄여 적용할 수 있습니다. hook이 없는 역할에는 업무 중립적인 완료·교정 안내만 전달합니다. 처음부터 도구가 없는 역할에는 도구 종료 안내를 주입하지 않습니다. `validationMs`는 동기 `guard.finalize` 소요 시간만 측정하며 모델 생성·수정 시간과 구분합니다. 공개 진단에는 검증 시간·스키마 오류 수/종류만 추가하고 입력값·필드 경로·원문은 넣지 않습니다.

## 구성

- `runtime.ts`: 최대 12개 작업 입력, 배치 동시 실행 제한(기본 3), 작업/요청 ID 재사용, 대화 후속 실행, 취소·턴 제한·유휴 시간 제한.
- `execution-index.ts`: 단일 writer 서비스의 조회용 메모리 색인. 실행 ID·소유자·문맥·접수 키·상태·파일 위치만 유지하며 프롬프트·결과·대화는 보관하지 않습니다.
- `session.ts`: 준비/열기/요청/이벤트/취소/사용량/정리 계약.
- `diagnostics.ts`: 선택적 세션 오류 metadata를 고정된 단계·코드·HTTP 상태·모델 종료 사유로 제한합니다. `SessionOutcome`과 도구/턴 이벤트의 진단은 기존 실행 이벤트에 저장하고 호스트 로그에 투영합니다. 원본 예외·인자·응답은 투영하지 않으며 실행 상태와 재시도 정책은 그대로 유지합니다.
- `native/loop-policy.ts`: guard 독립 실행 한도, 예산 집계와 취소 가능한 대기.
- `native/session.ts`: 모델→도구→모델 루프. 역할 허용 도구와 호스트 제공 도구의 교집합만 사용하고 JSON Schema를 검사합니다.
- `native/provider.ts`: OpenAI Responses·호환 Chat Completions와 Anthropic Messages SSE. 환경 변수 인증, 타임아웃, 완료 상태·사용량·캐시·비용 근거를 보존합니다.
- `native/journal.ts`: 호출 전 기록과 append/fsync. 손상된 JSONL은 자동으로 자르거나 초기화하지 않습니다.
- `native/tools.ts`: 경로 제한을 검사하는 파일 도구와 명시적으로 활성화하는 셸.
- `profiles.ts`/`plugin.ts`/`skills.ts`: 역할 검증, 신뢰된 플러그인 계약, 스킬 발견/호출. 자식은 명시적 역할과 스킬만 받고 부모 대화를 받지 않습니다.

모델 HTTP 실패는 `MODEL_HTTP_ERROR`와 `httpStatus`, `providerProtocol`을 기록합니다. 오류 JSON은 최대 16 KiB·1초 안에서만 읽고, 허용 목록에 있는 `providerErrorType`·`providerErrorCode`·`providerErrorReason`만 기존 실행 이벤트와 로그에 추가합니다. 메시지·요청 ID·본문은 저장하거나 로그에 복사하지 않습니다. 본문을 읽지 못하거나 알려진 형식이 아니어도 원래 HTTP 실패를 보존하고 자동 재시도하지 않습니다.

`credit_balance_low`는 알려진 잔액 부족 메시지, `spend_limit_reached`는 명시적 사용 한도 메시지 또는 `enforced_spend_limit_reached` 코드에서만 나옵니다. [Anthropic 사용 한도 계약](https://platform.claude.com/docs/en/api/rate-limits)에 따라 HTTP 400만으로 요청 형식 문제와 계정 사용 한도를 구분할 수 없습니다. 분류값이 없는 기존 기록에서 구체적인 원인을 복원할 수는 없습니다. `tests/provider-http-error.test.mjs`와 `tests/execution-diagnostics.test.mjs`가 본문 제한·비밀값 제외·단일 호출·실행 로그 전달을 로컬 fixture로 검증합니다.

## 플러그인

개발 보조 역할은 `dev-agents`, 보안 진단은 `pen-agent`가 소유합니다. 새 플러그인은 기본 export로 아래 형태를 제공합니다. 경로는 절대 경로로 지정합니다.

```ts
// packages/my-domain/plugin.ts
import type { AgentPlugin } from '../../agent-runtime/plugin.ts';

export default {
  name: 'my-domain',
  agents: [{
    name: 'my-reader', description: 'Read assigned source.',
    instructions: 'Return observed evidence and uncertainties.',
    tools: ['read', 'grep', 'find', 'ls'],
  }],
  skillDirectories: [],
  readRoots: [],
} satisfies AgentPlugin;
```

설정의 `plugins`에 모듈 경로를 지정하고 `--trust-project`를 사용합니다. 플러그인은 실행 가능한 신뢰 코드입니다. 중복 이름과 역할의 `agent_list/run/continue` 요청을 거부합니다. `assistant` 이름은 부모 호스트용으로 예약합니다. 부모의 control tools는 호스트가 생성하며 플러그인 자식에게 제공하지 않습니다.

번들 선택은 호스트 설정의 `packages`에서 합니다. 생략 시 `dev-agents`·`pen-agent`를 로드합니다. `[]`이면 번들 없이 assistant와 명시한 외부 플러그인만 사용합니다. `agent-host/catalog.ts`가 선택한 모듈만 import하므로 실행 기반은 pen-agent 소스 없이 사용할 수 있습니다. 새 업무 플러그인은 기존 `plugins`에 경로를 추가하면 되며 기반 코드 수정이 필요하지 않습니다.

호스트는 역할 정의·명시한 스킬 본문·정책과 신뢰한 프로젝트 지침을 기동 시 복사·고정합니다. 모듈 export나 파일을 수정해도 실행 중인 정의를 다시 읽지 않습니다. 내장 파일 읽기도 등록된 지침의 스냅샷을 사용하며 해당 파일에 대한 내장 쓰기는 거부합니다. 일반 참조자료·대상 소스와 외부 도구/셸 읽기는 고정하지 않습니다. 패키지 변경은 프로세스 재시작으로 적용하며 모델 선택·역할별 모델 배정은 계속 변경할 수 있습니다.

## 기록·재개

서비스는 저장소 잠금을 확보하고 복구·journal 검증을 마친 뒤 `task.json`에서 조회 색인을 재구축합니다. 저장의 원자적 교체와 fsync가 성공한 뒤 색인을 갱신합니다. 실행 상태 한 건 조회는 해당 segment만 읽으며, 스케줄러는 `queued`·`input_required` 작업만 읽습니다. 완료 이력을 매초 다시 읽지 않습니다. 권한·역할·모델 검사는 선택한 원본 기록과 문맥에 대해 계속 수행합니다. 색인 파일이나 별도 실행 원장은 만들지 않습니다.

색인은 서비스의 배타적 writer 수명 안에서만 사용합니다. 실행 중 저장 파일을 외부에서 수정하는 것은 지원하지 않으며, 오프라인 복구 후 재시작하면 다시 구성됩니다. 선택한 파일의 손상·유실과 기동 시 중복 실행 ID는 오류로 처리합니다. CLI의 독립 읽기는 기존 디스크 조회를 유지합니다. 전체 목록 조회·기동 검증과 한 segment 내부의 긴 대화 비용까지 일정 시간으로 만드는 변경은 아닙니다.

작업 디렉터리의 `task.json`에 기존 호출/결과를, `conversation.jsonl`에 대화·도구 결과·공급자 사용량을 기록합니다. 부모의 자식들은 `<parent>/delegates/`에 기록합니다. 현재 새 작업 기록은 version 3으로 모델 선택·실행 정책을 보존하며, task 기록 버전과 backend의 `native-v1`/`native-v2`는 별도 항목입니다. 기존 version 2/native 기록을 보존하고, 이전 version 1/backend 미지정 기록은 Pi로 간주해 읽기만 지원합니다.

준비 단계는 모델·도구를 호출하지 않습니다. 런타임이 대화 경로를 저장한 다음 실행기를 엽니다. 세션 헤더에는 모델 연결·시스템 지침·도구 정의·권한의 해시를 보존하므로 설정을 바꾼 채 같은 대화를 계속하지 못합니다. 키 값은 기록하지 않고 매 요청 시 지정한 환경 변수에서 읽습니다.

새 기록은 호스트가 공급하는 선택적 `catalogHash`도 저장합니다. 호스트는 정의가 다른 후속 실행과 모델 전환을 거부하고, 런타임도 기록의 해시가 실행 옵션과 일치하는지 검사합니다. 완료 결과와 사용량의 조회는 유지합니다. 해시가 없던 과거 기록에 값을 추정하거나 자동으로 추가하지 않습니다.

프로세스 종료 후 동일 요청은 `interrupted` 결과를 돌려주고 실행하지 않습니다. 명시적 후속 요청에서 결과 없는 과거 tool call에는 효과를 알 수 없다는 결과를 남깁니다. 완료 도구를 replay하지 않습니다. 재시도 여부는 기존 효과를 확인한 새 명시적 요청으로 결정합니다. 손상된 journal·없는 대화는 복구했다고 가정하지 않습니다.

`owner.lock`은 로컬 프로세스의 단일 작업 소유권입니다. 다중 호스트/공유 네트워크 파일시스템용 잠금이 아니며 동일 작업을 여러 복구 프로세스로 동시에 열지 않습니다. 외부 효과 롤백·전원 장애 내구성·exactly-once 보장은 없습니다.

## 권한·사용량

파일 읽기·쓰기 루트와 심볼릭 링크/하드 링크·민감 경로를 검사합니다. 도구별 입력은 Ajv로 검사하며 알 수 없는 필드도 거부합니다. 파일 작업 검사는 OS 샌드박스나 공격자가 동시에 변경하는 파일시스템에 대한 원자적 격리가 아닙니다. 셸을 활성화하면 OS 권한이 적용됩니다. 자식도 같은 호스트 정책을 통과하며 역할의 도구 목록이 추가로 제한합니다. 역할별 산출물 소유권과 Verifier 결론 비노출은 도메인 플레이북의 책임으로, 아직 원본 봉인 게이트를 강제하지 않습니다.

사용량은 요청별 원본 receipt를 포함한 누적 목록입니다. 누락된 receipt나 과거 중단이 있으면 `usageComplete: false`입니다. 비용은 명시한 단가를 사용한 추정치이며, 단가가 없으면 `null`입니다. 별도 비용 상한이나 결제 기록으로 간주하지 않습니다. HTTP 오류·잘린 스트림·출력 한도에 걸린 응답은 정상 완료로 바꾸지 않고 전송 자동 재시도/모델 폴백도 하지 않습니다.

`maxTotalTokens`를 설정한 실행은 guard와 무관하게 최근 receipt의 총토큰과 증가분으로 추가 작업·최종 응답에 필요한 여유를 추정합니다. 두 요청의 예상 여유가 부족하면 최종 작성으로 전환하고 새 도구 호출을 거부합니다. 호스트 소유의 `policyFinalization`을 기존 message journal에 기록하며, 공급자가 보낸 동명 metadata는 제거합니다. 이 결정과 실제 사용량은 선택한 예산 범위 안에서 재개해도 초기화하지 않습니다. 숫자와 boolean만 허용하는 예산 로그 투영을 사용하고 원본 사용량 증빙은 보존합니다. 예측으로 실제 사용량을 대체하거나, 이미 소진한 예산에 추가 호출을 허용하지 않습니다. 새 예산 정책은 session binding에 포함하므로 이전 정책의 대화를 자동으로 재해석하지 않습니다.

## 실행 정책과 호환성

`AgentProfile.execution`은 역할 기본값이며 호스트 `execution`·`execution.roles`와 스킬/위임 상한을 기존 라우터에서 합성합니다. `maxTurns`, `idleTimeoutMs`, `executionTimeoutMs`에 더해 `maxToolRequests`, `maxTotalTokens`, `maxConcurrentTools`, `maxCorrections`, `noProgressTurns`를 같은 계약으로 처리합니다. 현재 호스트·스킬 상한은 더 넓은 역할 설정을 제한하며 저장된 더 엄격한 한도도 유지합니다. 가드의 옛 `limits` 필드는 조용히 무시하지 않고 로드 시 거부하므로 역할 `execution`으로 이전해야 합니다. 직접 backend를 만드는 코드는 `NativeOptions.limits`를 사용합니다.

서비스의 `executionTimeoutMs` 상한도 백엔드 생성 전에 합성해 저널과 실행 기록에 동일하게 고정하며 자식 위임에도 전달합니다. 같은 실효 한도는 설정 키의 입력 순서와 무관하게 같은 binding을 만듭니다. 후속 요청이 일부 상한을 생략해도 저장된 더 엄격한 값은 유지합니다. 실제 정책 변경이나 과거의 불일치한 binding은 자동으로 덮어쓰지 않습니다.

직접 native backend를 조립할 때는 `NativeOptions.limits`를 전달합니다. 생략한 기본값은 60턴·도구 요청 1,000개·900초·동시성 1·교정 0회입니다. 토큰·진전 없음 한도는 선택 사항이며 토큰 한도를 설정하면 완전한 사용량 receipt가 없을 때 추가 실행을 막습니다. 응답 후 집계하므로 이 한도는 절대 과금 상한이 아닙니다.

`budgetScope` 기본값 `execution`은 같은 실행 ID의 입력 재개에서 턴·도구·토큰·교정 한도를 유지하고 새로운 실행 ID에서 초기화합니다. 대화와 전체 사용량 기록은 보존합니다. 서비스는 기존 실행 원장의 `activeMs`를 전달해 사용자 입력 대기 시간을 실행 제한에서 제외합니다. 실행 원장이 없는 직접 호출의 재개는 보수적으로 첫 요청 이후 벽시계 시간을 사용합니다. `conversation`은 대화 전체에 한도와 첫 요청부터의 기한을 적용하며, 필요한 역할이 명시적으로 선택합니다.

`parallelSafe: true`인 도구만 `maxConcurrentTools` 안에서 함께 실행합니다. 나머지 도구는 순서 장벽이며 파일 쓰기·셸·입력 요청·위임은 기본 순차 실행입니다. 파일 읽기와 지식 조회 도구는 병렬 안전성을 표시합니다. 단순 활동 신호 `progress()`와 의미적 진전 표시 `markProgress()`는 구분합니다. 선택적 `noProgressTurns`는 신뢰된 도구의 `markProgress()` 또는 guard 결과의 `progress`만 사용합니다. 모델의 동일 이름 metadata는 제거합니다.

`SessionRequest.caller`는 인증된 `principalId`·`workspaceId`를 전달하고 native가 복사·고정해 `ToolContext.caller`에 제공합니다. 큐 실행에서는 실행 원장의 주체와 일치해야 합니다. 도구 인자나 guard의 `task`는 인증 주체를 대체하지 않습니다. `requiresCaller` 도구가 선택됐는데 주체가 없으면 모델 호출 전에 실패합니다. 주체가 바뀐 대화의 재개도 거부합니다. 업무 tenant·조회 범위 검증과 upstream 권한 집행은 별도로 유지합니다.

신규 저널의 format은 `agent-runtime`, version은 2입니다. `pentest-agent` v1/v2는 역사적 읽기·검사·허용된 문맥 이전을 위해 인식하며 원본 파일을 다시 쓰지 않습니다. 이번 루프 정책·프롬프트·인증 binding 전환 전의 대화는 자동 재개하지 않습니다. 배포 시 활성 작업을 종료/정리하고 새 문맥·작업으로 시작합니다. 기록·근거·사용량·완료 결과의 조회는 보존하며 과거 binding을 새 값으로 덮어쓰지 않습니다.

일반 출력 실패는 `output_validation`/`OUTPUT_INVALID`이며 도메인 오류의 해석은 해당 패키지가 담당합니다. `compat/diagnostics-v1.ts`는 기존 공개 오류 코드·필드의 고정 허용 목록만 보존합니다. 새 도메인의 판단 로직을 이 호환 목록이나 런타임에 추가하지 않습니다.

도메인 코드의 동적 등록이나 별도 `domainCode` 필드는 아직 구현하지 않았습니다. 호환 목록에 없는 패키지 오류는 공통 진단으로 축약됩니다. 확장 시 패키지 카탈로그에 선언한 제한된 코드 집합을 검증·고정하는 설계가 필요합니다. 임의 문자열을 정규식만 검사해 공개하는 방식은 예외·비밀값 유출을 막지 못합니다. 이 검토에서 공개 오류 계약은 넓히지 않았습니다.

도구 인자·정책·실행 예외는 기본적으로 원문을 모델이나 도구 실패 메시지에 복사하지 않고 고정 진단과 안내를 전달합니다. 신뢰된 도구는 `ToolError.modelMessage`에 검토된 안내를 명시할 수 있으며 최대 2,000자입니다. 기본 최종 출력 교정도 예외 원문을 포함하지 않습니다. 패키지의 명시적 교정 훅과 `modelMessage`는 신뢰 경계이므로 upstream 오류 본문이나 자격증명을 그대로 넣지 않아야 합니다. 성공한 도구 결과, 운영자용 오류 기록, 이미 저장된 과거 대화 전체를 정제하는 기능은 아닙니다.

취소나 기한 만료 시 비협조적인 공급자·도구를 기다리지 않고 반환합니다. 늦은 응답과 활동 callback은 결과·저널을 바꾸지 않으며 완료 여부를 모르는 도구는 재실행하지 않습니다. 이는 외부 효과 롤백이나 실제 원격 작업 종료의 보장이 아닙니다.

## 도구 입력 정정

Anthropic 어댑터가 `message_stop`과 `stop_reason: tool_use`까지 받은 뒤 도구 입력 JSON 문법 오류를 발견하면, 해당 응답의 도구 배치 전체를 폐기합니다. 문법을 임의로 복구하거나 정상 입력인 다른 호출만 실행하지 않습니다. 어댑터는 `ProviderError.correction: tool_input_json`으로 이 상태를 명시하며, 오류 코드만으로 추가 요청을 허용하지 않습니다.

공통 세션은 완전한 사용량 영수증과 남은 `maxCorrections`·턴·토큰·시간이 있을 때 업무 중립적인 정정 메시지를 기록하고 새 모델 턴을 요청합니다. 기존 최종 출력 교정과 같은 횟수를 차감하며 별도 루프나 추가 예산은 없습니다. 정정 턴도 과금될 수 있고 누적 사용량에 포함됩니다. 도구가 이미 닫힌 단계에서는 최종 응답만 요청합니다. 교정 0회, 한도 소진, 사용량 누락, 취소, HTTP/전송 실패, 미완결 스트림, `max_tokens`에는 적용하지 않습니다.

`correction(error).maxAttempts`는 누적 **최종 출력 교정**에 대한 추가 상한입니다. 공급자 도구 입력 정정은 전체 `maxCorrections`에서 차감하지만 이 최종 출력 상한에서는 제외합니다. 예를 들어 전체 2회·최종 출력 1회이면 도구 입력 정정 후 최종 출력 교정 1회가 남습니다. 도구 입력 정정만 2회 사용하면 최종 출력 교정도 더 이상 허용하지 않습니다. 기존 `policyCorrection`과 `policyFinalization` 기록에서 두 횟수를 복원하며, 오류 종류 변경이나 같은 예산 범위의 재개로 초기화하지 않습니다. 판정·스키마 검증을 완화하거나 도구를 다시 열지 않습니다.

거절된 응답의 일반 텍스트와 사용량·고정 진단은 기존 저널에 남기고, 파싱 불가능한 도구 입력·미완성 native 블록은 후속 요청에 보내지 않습니다. 빈 assistant 텍스트는 Anthropic 전송에서 생략합니다. 이전 정상 턴의 서명된 thinking·도구 결과는 그대로 유지하며 실행했던 도구를 재생하지 않습니다. 교정 여부는 기존 `policyCorrection`으로 재개 시 복원하고, 오류 턴은 `turn.finished`의 진단·`needsFollowup`으로 관측합니다.

도구 입력 정정은 `loopPolicy.version: 2`에서 도입했고, 현재 예외 원문 비전달 계약은 `loopPolicy.version: 3`으로 고정합니다. 이전 binding의 대화는 자동 재개하지 않으며 새 문맥으로 시작해야 합니다. 저널 형식은 계속 `agent-runtime` v2이고 기존 기록·근거·사용량은 변경하지 않습니다. `tests/tool-input-correction.test.mjs`, `tests/provider.test.mjs`, `tests/execution-diagnostics.test.mjs`, `tests/runtime-boundary.test.mjs`가 로컬 모의 공급자로 정정·배치 미실행·예산·재개·진단·예외 원문 비전달을 검증합니다.

## 검증

`tests/runtime-boundary.test.mjs`는 가드 없는 실행의 한도·병렬 안전성·취소·주체 고정·호환 읽기를 검사합니다. `test:core`는 외부 패키지 없는 핵심 계약을, `test:runtime`은 독립 세션·파일 도구·HTTP 프로토콜·CLI 위임을 검사합니다. `test:recovery`는 별도 프로세스를 SIGKILL한 뒤 기록과 효과를 확인합니다. `installation.test.mjs`는 Pi 없는 별도 소스 디렉터리에서 독립 설치·타입 검사·실행을 검사합니다. 실제 공급자·대상·DB를 호출하지 않습니다.

Anthropic 공급자의 선택적 `promptCaching: "ephemeral"`은 Messages API 최상위
`cache_control`로 전달되며 기본 5분 자동 캐싱을 사용합니다. 서명된 thinking과
도구 transcript는 수정하지 않습니다. 설정을 생략하면 기존 요청·binding이
유지되며, 활성화한 설정은 provider binding에 포함됩니다. 다른 프로토콜에서는
이 옵션을 거부합니다. 캐시 토큰은 기존 usage 영수증과 총 토큰 한도에 유지됩니다.
