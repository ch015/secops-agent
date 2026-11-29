# 모델 라우팅과 상시 대기 에이전트 서비스 상세 명세

작성일: 2026-10-29 · 갱신: 2026-11-09 · 명세 버전: 0.4 · 상태: 구현 계약과 명시한 후속 범위

우리 에이전트 자체를 상주 서비스로 확장한다. 사용자는 CLI·HTTP API로 업무를 지시하고 같은 진입점에서 추가 질문과 결과를 받는다. A2A는 후속 범위이며, 메신저 같은 외부 채널은 이 저장소 밖의 어댑터가 HTTP API를 호출하는 방식으로 연결한다. 터미널에서 모델을 선택하고 역할마다 모델을 배정할 수 있다. 호스트는 연결 유지·사용자 확인·대화 연결·작업 접수·결과 전달을 직접 담당하며, 요청이 없거나 추가 입력을 기다리는 동안 모델을 호출하지 않는다. 모든 진입점은 기존 AgentRuntime의 작업·대화·사용량 기록을 공유한다.

CLI 모델 선택·공통 서비스·HTTP/SSE·도구 연결·패키지 guard는 구현됐다. A2A는 후속 범위이고 메신저 채널 연동은 이 저장소 범위 밖이다. 설정 예시는 [host 설정](../config.multi-model.example.json)과 [서버 설정](../server.example.json), 컨테이너 예시는 `docker/`와 [`docker-compose.yml`](../docker-compose.yml)을 따른다. 기존 기록·출처 보존 계약은 [런타임](../agent-runtime/README.md)과 [Pi 제거 기록](pi-decoupling.md)에 있다.

## 1. 범위와 완료 조건

### 1.1 현재 구현과 추가 범위

| 기능 | 현재 구현 | 남은 범위 |
|---|---|---|
| CLI·모델 | 선택 메뉴·역할 배정·원격 접속·등록 모델 간 명시적 문맥 전환 | guard 대화의 모델 전환은 거부 |
| API·실행 | 비동기 접수·입력·취소·HTTP/SSE·산출물·소유권·영속 복구 | 운영 부하·장애 인수 |
| 패키지·정책 | 시작 시 선택/정의 고정, 도구·guard·역할/스킬 정책 | 도메인별 추가 계약 |
| 위임 인증 | 외부 어댑터용 ES256 서명 위임 검증(`agent-protocol/identity`) | 어댑터 자체는 이 저장소 범위 밖 |
| RAG | v1/v2 조회 도구 라이브러리, 소스 등록과 제한된 Confluence/문서 피드 수집 CLI | 기본 패키지 연결, 운영 검색·색인·ACL resolver·CVE |
| A2A | 미구현 | 아래 목표 계약을 구현·검증해야 활성화 가능 |
| 메신저 채널 | 이 저장소 범위 밖 | 17절의 경계를 지키는 외부 어댑터 |

첫 출시는 한 호스트의 한 서비스 프로세스와 로컬 파일 저장소를 대상으로 한다. 모델 통신은 OpenAI 호환 Chat Completions·OpenAI Responses·Anthropic Messages 어댑터를 사용한다. 공급자 기능 확대나 인증 방식 변경은 별도 작업이다.

외부 A2A 에이전트에 일을 맡기는 클라이언트, OAuth 로그인, 원격 모델 목록 자동 수집, 자동 모델 폴백, 자동 문맥 요약, 분산 워커와 DB 전환은 후속 범위다. MCP 도구 연결·등록한 외부 API 호출·역할/스킬의 실행 정책은 18절의 범위로 포함한다. 기존 보안 분석·증거·검증·발행 계약은 이 명세로 대체하지 않는다.

메신저 채널 연동은 이 저장소에 포함하지 않는다. 외부 어댑터는 기존 HTTP API와 위임 인증을 사용하며, 지켜야 할 경계는 17절에 정리한다. 메신저 SDK를 공통 런타임에 결합하지 않는다.

### 1.2 핵심 인수 시나리오

1. CLI에서 모델 목록을 열고 다른 모델을 선택한 뒤, 이전 대화의 문맥을 이어 질문한다.
2. 선택한 패키지의 두 역할을 서로 다른 모델에 배정하고 한 위임 배치에서 실행한다. 개발/모의 패키지로 공통 계약을 검증하고 보안 역할은 패키지별 사례로 다룬다.
3. 서버가 입력 없이 60초 이상 대기하는 동안 모델 호출이 0회다.
4. API로 제출한 작업이 접속 종료 후에도 진행되며, 다시 연결해 결과를 확인한다.
5. 같은 요청 식별자로 재전송해도 새 모델 호출이나 도구 효과를 만들지 않는다.
6. 외부 A2A 클라이언트가 기능을 발견하고 작업 제출·조회·구독·취소를 수행한다.
7. 서버 재시작 뒤 완료 결과·사용량·입력 대기는 보존되며, 실행 중이던 외부 효과는 자동 재실행하지 않는다.
8. 외부 채널 어댑터가 같은 요청을 재전달해도 중복 키로 같은 execution을 참조하며 작업이 중복 실행되지 않는다.

### 1.3 기반 플랫폼과 업무 패키지의 경계

우선 완성할 대상은 여러 업무를 수용하는 호스트·런타임이다. `pen-agent`와 `dev-agents`는 각각 역할·스킬·참조자료·업무 정책을 제공하는 패키지다. 공통 기반은 패키지 등록·선택·검증, 모델/도구 연결, 실행 수명·기록·복구, 권한과 통신을 담당한다. 업무별 판단·DB·산출물 확정 조건은 각 패키지에 둔다.

기반의 인수는 pen-agent를 선택하지 않은 구성에서도 기동·역할 위임·모델 전환·입력 대기·취소·복구와 외부 접속이 동작하는지를 포함한다. 번들 선택은 구현했으며 기존 AgentPlugin과 실행 기록을 확장한다. 기존 기본 구성·과거 기록은 보존하고, 패키지 변경으로 이미 저장된 역할·지침·권한을 암묵적으로 바꾸지 않는다.

workspace 설정의 `packages?: string[]`가 번들 선택이다. 생략하면 `dev-agents`와 `pen-agent`, 빈 배열이면 번들 없이 assistant만 기동한다. `plugins`는 기존의 신뢰된 외부 모듈 경로 목록으로 추가 적용하며 `--trust-project` 계약을 유지한다. 미선택 번들은 import하지 않으며 소스 디렉터리를 설치에서 제외할 수 있다. 이름 중복·알 수 없는 번들·역할 충돌·등록되지 않은 역할 배정과 도구는 시작을 거부한다.

선택·역할·스킬 본문/정책·신뢰한 프로젝트 지침은 기동 때 복사·고정한다. 파일 수정이나 API 요청으로 다시 로드하지 않으며 변경 적용에는 프로세스 재시작이 필요하다. 내장 파일 도구는 등록된 지침 파일의 시작 시 본문을 읽고 해당 파일 쓰기를 거부한다. 일반 참조자료·소스·셸 및 외부 도구 읽기는 고정 대상이 아니다. 모델 메뉴와 역할 모델 배정은 계속 사용 가능하다.

새 task/segment는 기존 기록의 선택적 `catalogHash` 필드에 정의 해시를 보관한다. 역할·스킬 본문·패키지 선택 등이 달라지면 후속 실행과 문맥을 잇는 모델 전환을 `CATALOG_CHANGED`(HTTP 409)로 거부하며 원래 구성 복구 또는 새 문맥이 필요하다. 대기 작업도 바뀐 정의로 실행하지 않는다. 완료 결과·원본 대화·사용량의 조회와 기존 모델 고정 계약은 유지한다. 과거 해시 없는 기록은 자동 변경하지 않고 원래 지침·도구·권한 검사로 보호한다.

진단 정확도·진단 DB/AST/봉인/발행 연결은 pen-agent의 후속 범위이며 기반 플랫폼의 완료를 가로막는 조건으로 두지 않는다.

## 2. 구성과 책임

```mermaid
flowchart TD
    C[로컬 CLI] <--> S
    U[API 클라이언트] -->|bearer token| H
    X[외부 채널 어댑터 - 범위 밖] -->|서비스 토큰과 서명 위임| H
    subgraph HOST[agent-host 프로세스]
        H[HTTP API와 권한 검사] <--> S[AgentService]
        S --> M[모델 선택과 설정 고정]
    end
    M --> R[AgentRuntime]
    R --> B[SessionBackend]
    B --> N[모델 통신과 도구 실행]
    R --> D[작업 기록]
    B --> J[대화와 도구 효과 기록]
```

| 구성 요소 | 책임 |
|---|---|
| `agent-host/cli.ts` | 대화 UI·명령·로컬/원격 실행 |
| `agent-host/service.ts`, `model-router.ts` | 호출자·context·접수·수명·모델 선택 |
| `agent-host/api/` | HTTP 형식·인증·위임 검증·TLS·오류·SSE |
| `agent-host/tool-registry.ts`, `connectors/` | 로컬·HTTP·MCP·RAG 도구 연결과 권한 |
| `agent-runtime/runtime.ts`, `scheduler.ts` | 공통 작업·한도·잠금·취소·재개·기록 |
| `agent-runtime/native/` | 공급자 통신·journal·도구·문맥·guard |
| `packages/*` | 도메인 역할·정책·도구·출처 보존 |
| A2A | 아직 구현 경로 없음 |

외부 어댑터는 에이전트의 기존 HTTP API를 호출하며 호스트/런타임을 import하지 않는다. API·채널에 별도 finding 원장이나 모델 실행 루프를 만들지 않는다. 에이전트 실행 상태와 어댑터의 메시지 전달 기록을 구분한다. host `serve`의 `channels` 설정은 지원하지 않는다.

공통 서비스는 `listModels`, `listRoles`, `createContext`, `getContext`, `updateRouting`, `switchModel`, `submit`, `getExecution`, `listExecutions`, `provideInput`, `cancel`, `subscribe`, `getArtifact` 연산을 제공한다. 모델을 사용할 수 있는 연산은 `submit`과 `provideInput`으로 재개된 실행이다. 다른 연산은 모델 추론을 발생시키지 않는다.

## 3. 식별자와 데이터 관계

| 용어 | 의미와 보존 단위 |
|---|---|
| `workspaceId` | 운영자가 등록한 작업 공간 별칭. 원격 요청에서 임의 경로로 치환하지 않음 |
| `principalId` | 인증된 호출자. 작업 소유권과 접근 검사 기준 |
| `contextId` | 사용자가 보는 대화 문맥. 여러 실행과 모델 변경 구간을 묶음 |
| `segmentId` | 역할·모델·추론 수준·지침·도구·권한이 고정된 대화 구간. 기존 런타임 task ID에 대응 |
| `executionId` | 하나의 요청에 대한 실행. 기존 `calls[]`의 한 항목에 대응 |
| `requestId` | 기존 `run`/`continue` 호환 식별자. 새 실행 기록에 함께 보존 |
| `attemptId` | 추가 입력 후 같은 미완료 실행을 재개할 때 구분하는 시도 |
| `parentExecutionId` | 위임 관계. 다른 부모의 자식 작업을 이어 실행할 수 없음 |
| `artifactId` | 실행이 등록한 산출물 버전. finding ID나 증거 원장 ID를 대체하지 않음 |

`contextId`와 `executionId`는 서버가 생성하는 추측하기 어려운 ID를 사용한다. ID 자체는 접근 권한이 아니다. 기존 run/continue/inspect의 `--id` 의미를 유지하며, 서비스 chat은 `--context`로 재접속한다. 기존 chat 작업은 inspect/continue로 확인·후속 실행하고 자동 이관하지 않는다.

같은 context의 최상위 실행은 한 번에 하나만 접수한다. `queued`, `running`, `input_required`인 실행이 있으면 새 일반 요청은 `CONTEXT_BUSY`로 거부한다. 입력 응답·조회·취소는 허용한다. 별도 context는 병렬 실행할 수 있다. 자식은 각자 독립 구간을 가지며 부모 대화를 자동 상속하지 않는다.

A2A의 `contextId`는 서비스 context에, A2A Task ID는 execution에 대응한다. 완료된 작업 뒤의 후속 요청은 같은 context에서 새 execution을 생성한다. 이는 완료 Task의 재시작을 허용하지 않는 규칙에 맞춘다. [A2A 작업 수명주기](https://a2a-protocol.org/v1.0.0/topics/life-of-a-task/)

## 4. 설정 계약

### 4.1 작업 공간 설정

기존 `.pentest-agent.json`은 `schemaVersion: 2`를 지원한다. 다음 예시는 모델 ID·경로·키 참조를 환경에 맞게 채워 사용한다. 컨테이너 예시는 `docker/workspace.json`을 사용한다.

```json
{
  "schemaVersion": 2,
  "providers": {
    "primary": {
      "protocol": "openai-chat",
      "baseUrl": "https://api.openai.com/v1/",
      "apiKeyEnv": "OPENAI_API_KEY"
    },
    "secondary": {
      "protocol": "anthropic",
      "baseUrl": "https://api.anthropic.com/v1/",
      "apiKeyEnv": "ANTHROPIC_API_KEY"
    }
  },
  "models": {
    "general": {
      "provider": "primary",
      "model": "YOUR_GENERAL_MODEL_ID",
      "thinking": "off",
      "supportedThinking": ["off"],
      "supportsTools": true,
      "maxTokens": 8192,
      "timeoutMs": 180000
    },
    "deep": {
      "provider": "secondary",
      "model": "YOUR_REVIEW_MODEL_ID",
      "thinking": "off",
      "supportedThinking": ["off"],
      "supportsTools": true,
      "maxTokens": 8192,
      "timeoutMs": 180000
    }
  },
  "routing": {
    "default": "general",
    "roles": {
      "assistant": "general",
      "va-auditor": "deep",
      "verifier": "deep"
    }
  },
  "execution": {
    "delegateConcurrency": 3,
    "maxTurns": 60,
    "idleTimeoutMs": 300000
  },
  "permissions": {
    "readRoots": [],
    "writeRoots": [],
    "allowShell": false,
    "shellTimeoutMs": 60000
  }
}
```

### 4.2 설정 검증과 호환

위 항목의 의미는 다음과 같이 적용한다. 공급자에는 연결 정보, 모델에는 선택 가능한 실행 설정을 둔다. 별칭은 소문자 영문자로 시작하는 영문·숫자·하이픈 1~64자로 제한하고 `default`는 CLI의 상속 지정용으로 예약한다. 역할 이름은 로드된 카탈로그와 대조한다.

모델의 `prices`는 기존 단가 형식을 유지하며, 단가 없는 비용은 `null`이다. `supportedThinking`과 `supportsTools`는 운영자 선언이며 실제 모델 검증 완료 표시가 아니다. 프로토콜 제약과 충돌하는 선언, 없는 공급자·별칭·역할 참조, 알 수 없는 필드는 오류다. 추론 수준을 지원하지 않으면 낮은 값으로 몰래 대체하지 않는다.

`plugins`·`skillDirectories`와 경로·셸 권한의 의미는 기존과 같다. `readRoots: []`는 추가 읽기 루트 없음, `writeRoots: []`는 파일 쓰기 금지다. `writeRoots` 생략 시 기존 artifacts 기본값을 사용한다. 키 값은 환경 변수로만 제공한다.

기존 단일 `provider` 설정은 메모리에서 `legacy-default` 모델 하나로 정규화한다. 원본 파일을 자동 수정하지 않는다. 구 형식과 새 형식을 섞으면 `CONFIG_FORMAT_CONFLICT`로 거부한다. 로컬 CLI의 명시적 `/routing save`는 외부 수정 여부를 확인하고 검증한 v2 설정을 원자적으로 저장하며 비밀 값은 기록하지 않는다.

인증 변수 존재 여부를 `credentialsPresent`로 표시하되 유효한 키·모델 접근 권한을 검증했다고 표시하지 않는다. 모델 목록을 열거나 `doctor`를 실행할 때 공급자 API를 조회하지 않는다.

### 4.3 서버 설정

서버 설정은 운영자가 명시한 별도 파일 `.pentest-agent-server.json`에 둔다. 저장소 기본 예시 파일과 실제 환경 파일을 분리한다.

```json
{
  "schemaVersion": 1,
  "kind": "server",
  "listen": { "host": "127.0.0.1", "port": 8080 },
  "api": { "enabled": true },
  "a2a": { "enabled": false, "defaultWorkspace": "audit" },
  "workspaces": {
    "audit": {
      "cwd": "/srv/targets/approved-project",
      "config": "/srv/config/audit.json",
      "trustProject": false
    }
  },
  "principals": {
    "operator": {
      "tokenEnv": "PENTEST_AGENT_API_TOKEN",
      "workspaces": ["audit"],
      "roles": ["assistant", "va-auditor", "verifier", "pentester", "reporter"],
      "models": ["general", "deep"],
      "allowModelOverride": true
    }
  },
  "limits": {
    "maxActiveExecutions": 4,
    "maxQueuedExecutions": 128,
    "maxConcurrentModelRequests": 8,
    "maxConcurrentTools": 8,
    "maxInputWaitExecutionsPerPrincipal": 32,
    "queueTimeoutMs": 300000,
    "executionTimeoutMs": 900000,
    "inputTimeoutMs": 86400000,
    "shutdownGraceMs": 30000
  }
}
```

서버 설정의 경로는 설정 파일 위치 기준으로 정규화한다. 작업 공간 설정의 권한·플러그인 경로는 기존처럼 해당 workspace의 `cwd` 기준이다. 명시적으로 선택한 서버 설정이 workspace 설정 파일을 선택할 권한을 부여하지만, 대상의 `AGENTS.md`나 실행 플러그인 신뢰는 `trustProject`로 별도 결정한다.

첫 출시는 등록한 호출자가 같은 운영 주체를 신뢰하는 환경을 대상으로 한다. bearer token은 환경 변수에서 읽고 인증 비교·오류 응답에서 값이 노출되지 않게 한다. 루프백 밖에서는 운영자가 준비한 TLS 종단과 비공개 백엔드 연결을 요구한다. 서버 설정에 API 키·접근 토큰의 평문 값을 저장하지 않는다.

## 5. 모델 선택과 역할 배정

### 5.1 라우팅 순서

새 구간을 만드는 실행의 모델은 다음 순서로 결정한다.

1. 호출자가 명시한, 허용된 `modelAlias`.
2. 현재 context의 해당 역할에 대한 임시 배정.
3. 작업 공간 설정의 `routing.roles[role]`.
4. 작업 공간의 `routing.default`.

기존 구간을 이어가는 실행은 저장된 모델 스냅샷을 사용한다. 일반 후속 요청에 다른 모델을 넣으면 `MODEL_SWITCH_REQUIRED`로 거부하며 명시적 전환 연산으로 안내한다. 모델 별칭의 설정이 달라져도 기존 작업이 다른 공급자나 endpoint로 이동하지 않는다.

`/model`은 사용자와 직접 대화하는 최상위 역할의 모델을 바꾼다. 일반 chat의 역할은 `assistant`다. 부모 모델을 바꿨다는 이유로 자식 모델이 바뀌지 않는다. `/role verifier deep`는 이후 새 verifier 작업에 적용되며 이미 만들어진 verifier의 후속 요청은 원래 모델로 실행한다.

모델 변경·실행 접수·역할 배정은 context revision 검사와 잠금 안에서 처리한다. 접수된 작업에는 공급자 프로토콜·endpoint·실제 모델 ID·추론 수준·출력 한도·단가·역할/권한 해시·선택 근거·설정 해시를 고정한다. 비밀 값은 포함하지 않는다. 큐에서 기다리는 사이 설정이 바뀌어도 다시 라우팅하지 않는다. 실행 직전 현재 접근 권한을 재검사하며, 권한이 취소됐으면 실행을 거부한다.

`agent_list`는 호출자에게 허용된 역할의 실제 도구와 새 작업에 적용될 모델·선택 근거를 제공한다. 모델이 생성하는 `agent_run` 인자로 모델·endpoint·인증·권한을 바꾸지 못하게 한다. 자식도 같은 호출자의 역할·모델 제한을 적용한다.

### 5.2 저장 범위

대화 중 선택은 context의 설정 덮어쓰기로 저장하여 재접속 때 복원한다. 작업 공간 기본값 변경은 명시적 `/routing save`로 수행한다. 로컬 관리 명령만 허용하며 원격 일반 호출자는 workspace 설정을 저장할 수 없다.

저장은 현재 설정을 다시 검증하고, 편집 시작 당시 파일 해시와 다르면 `CONFIG_CHANGED`로 중단한다. 성공 시 같은 디렉터리의 임시 파일에 쓰고 fsync·원자적 rename을 사용한다. 기존 비관련 설정을 유지하며 대상 소스 파일에 설정을 쓰지 않는다. `save`는 이후 새 context의 기본값에 영향을 주고 이미 접수된 실행에는 영향을 주지 않는다.

## 6. 모델 변경과 문맥 보존

일반 context의 명시적 모델 전환은 아래 절차로 구현했다. guard를 사용하는 context는 모델 전환을 거부한다. 컨테이너는 기동 시 설정의 기본 모델을 사용하며 작업 중 자동 전환·폴백을 하지 않는다.

현재 `runtime.ts`의 모델 일치 검사와 native journal의 binding 검사를 완화해서 모델을 바꾸지 않는다. 모델이 다른 새 segment를 만들고 출처를 연결한다.

1. context에 미완료 최상위 실행이나 미정리 도구 효과가 없음을 확인한다. 있으면 `CONTEXT_BUSY` 또는 `UNRESOLVED_EFFECTS`다.
2. 대상 모델 설정·권한·문맥 수용 가능성을 검사한다. 키 존재 확인은 가능하나 추론 호출은 하지 않는다.
3. 이전 구간의 전달 가능한 메시지를 새 구간의 초기 문맥으로 구성하고 원본 경로 대신 내부 출처 ID·해시를 남긴다.
4. 새 구간과 연결 정보를 저장한 후 context revision을 증가시킨다. 저장이 끝나기 전에 성공을 반환하지 않는다.
5. 다음 사용자 요청부터 새 모델을 호출한다. 전환 직후 자동 인사·요약·진단을 실행하지 않는다.

연결 저장 중 중단되면 새 구간이 참조되지 않은 준비 상태로 남을 수 있다. 모델·도구 실행은 하지 않은 상태여야 하며, 같은 전환 요청 ID로 재시도하면 같은 구간을 완성한다. 원본 구간을 삭제하거나 임의로 새 활성 구간을 선택하지 않는다.

### 6.1 전달할 문맥

- 사용자·최종 assistant 텍스트, 완결된 도구 호출/결과 쌍, 산출물 참조와 미확인 상태를 보존한다.
- 같은 모델·호환 설정의 일반 후속 실행은 기존 원본 기록을 그대로 사용한다.
- 모델을 바꾸는 경우 공급자 전용 서명·내부 추론 블록은 새 모델 요청에 전달하지 않는다. 원본에는 보존하며 변환 내역에 제외된 블록 유형을 기록한다.
- 사용자 메시지나 도구 결과를 시스템 지침으로 승격하지 않는다. 다른 권한의 구간에서 읽은 내용을 현재 권한보다 넓게 전달하지 않는다.
- 지원하지 않는 메시지 유형·불완전한 도구 쌍은 전환 오류로 처리한다. 숨은 자동 요약·앞부분 삭제는 하지 않는다.
- 사전 크기 검사는 알려진 모델 제한과 검증 가능한 계산기를 사용할 때만 확정 판정한다. 모델 한도나 계산기가 없으면 미검증 표시를 하고 원문을 보내며, 공급자 초과 오류는 명시적으로 반환한다. 이 경우에도 자동 축약하지 않는다.
- 과거 도구 호출을 문맥으로 전달해도 도구를 다시 실행하지 않는다. 전달된 호출에는 원본 실행 참조를 남긴다.
- 모델 전환은 부모가 이전 구간에서 만든 자식의 참조를 보존한다. 후속 자식 조회·재개는 원래 부모 context와 소유권을 검사하고 원래 자식 구간으로 연결한다.

입력 없이 새 대화를 시작하려면 `/new`를 사용한다. 전환으로 사용량을 새로 과금했다고 간주하지 않는다. 각 모델의 실제 새 요청 receipt만 합산하고, 서로 다른 모델의 누적 스냅샷을 중복 합산하지 않는다.

## 7. CLI 계약

새 명령은 다음과 같다. 기존 `run`, `continue`, `inspect`, `list`, `skills`, `doctor`와 종료 코드는 유지한다.

```text
npm run agent -- chat --config .pentest-agent.json
npm run agent -- run --config .pentest-agent.json --id audit-1 --agent va-auditor --model deep --prompt '지정 범위 분석'
npm run agent -- serve --config .pentest-agent-server.json
npm run agent -- chat --connect http://127.0.0.1:8080 --workspace audit --token-env PENTEST_AGENT_API_TOKEN
```

| 대화 명령 | 계약 |
|---|---|
| `/model` | 현재 모델과 등록 목록을 표시하고 검색·선택 메뉴 열기 |
| `/model <별칭>` | 현재 최상위 역할의 모델을 명시적으로 변경 |
| `/models` | 사용 가능한 모델과 설정·인증 준비 상태 조회 |
| `/roles` | 역할별 배정·실제 적용값·선택 근거 조회 |
| `/role <역할> <별칭>` | 이후 새 작업의 역할별 모델 배정 |
| `/role <역할> default` | context의 역할별 덮어쓰기 제거; 저장된 배정 또는 기본값으로 복귀 |
| `/thinking <수준>` | 현재 모델에 허용된 추론 수준으로 새 구간 연결 |
| `/routing save` | 로컬에서 현재 배정을 선택한 workspace 설정에 저장 |
| `/new` | 이전 기록을 유지하고 새 context 시작 |
| `/status` | 대화·실행·모델·추론 수준·사용량·서버 연결 상태 |
| `/cancel` | 현재 context의 활성 실행과 그 자식 취소 요청 |
| `/answer <입력ID> <응답>` | 구조화된 추가 입력에 응답 |
| `/exit` | 대화 UI 종료 |

모델 선택 메뉴는 실제 ID·공급자·추론 수준·현재 선택·인증 준비 여부를 표시한다. 방향키/Enter로 선택하고 Esc로 변경 없이 닫는다. 비TTY에서는 메뉴를 열지 않고 목록과 명시적 명령 사용법을 출력한다. TTY 제어 문자가 JSON 출력에 섞이지 않도록 UI는 stderr를 사용한다.

활성 실행 중 일반 메시지는 몰래 다음 요청으로 접수하지 않는다. 상태·취소 명령은 처리하고, 모델/역할 변경은 실행 종료 뒤 다시 하도록 알린다. CLI 입력 처리는 실행 await와 분리하여 `/cancel`이 즉시 작동해야 한다.

로컬 chat의 Ctrl-C는 첫 입력에 현재 실행 취소, 실행이 없을 때 종료로 동작한다. 취소가 진행 중일 때 두 번째 Ctrl-C는 프로세스를 종료할 수 있으며 미완료 효과는 다음 시작에서 interrupted로 확인한다. 원격 chat 종료·접속 해제는 서버 작업을 취소하지 않는다. 취소는 `/cancel`로 명시한다.

`--connect`에서는 로컬 모델 키·workspace 설정을 서버에 전달하지 않는다. 서버에 등록한 workspace와 호출자 토큰만 선택한다. 원격 연결 옵션과 로컬 `--cwd`·`--store`·실행 플러그인 옵션의 혼용은 오류다.

## 8. 접수와 실행 상태

### 8.1 기존 런타임 상태의 확장

새 execution의 상태는 기존 `calls[].result.status`에 둔다. 아래는 그 필드의 목표 상태이며 별도 API 원장으로 복제하지 않는다.

| 상태 | 의미 | 가능한 다음 상태 |
|---|---|---|
| `queued` | 기록 저장 완료, 실행 전 | running, cancelled, failed, rejected |
| `running` | 모델·도구·자식 실행 중 | input_required, completed, failed, cancelled, interrupted |
| `input_required` | 구조화된 추가 입력 대기 | queued, cancelled, failed |
| `completed` | 요청 처리 완료. 보안 진단의 확정·발행을 뜻하지 않음 | 없음 |
| `failed` | 실행 오류·시간 초과 | 없음 |
| `cancelled` | 취소 처리가 끝남. 이미 발생한 효과의 롤백을 뜻하지 않음 | 없음 |
| `interrupted` | 프로세스 중단으로 실행 결과가 확정되지 않음 | 없음 |
| `rejected` | 접수 후 권한 회수 등으로 실행을 거부함 | 없음 |

접수 전에 형식·권한 검사가 실패하면 execution을 생성하지 않고 요청 오류로 반환한다. 동일 terminal execution을 다시 running으로 바꾸지 않는다. 명시적 중단 후속 실행은 새 execution에 `continuesExecutionId`를 남기고 기존 기록과 원래 모델 구간을 참조한다.

추가 입력 대기는 terminal이 아니다. 입력ID와 답변 스키마가 일치하는 응답만 같은 execution의 다음 attempt로 접수한다. 대기 중 모델 연결·실행 슬롯을 점유하지 않는다.

### 8.2 추가 입력

호스트가 제공하는 `request_input`은 사용자/API와 직접 대응하는 최상위 실행에만 제공한다. 질문·필드 유형·필수 여부·선택지·입력ID를 저장하고, 해당 도구 호출의 대기 통지 결과를 기록한 다음 모델 루프를 멈춘다. 답변은 도구를 재실행하지 않고 새 입력 메시지로 추가하며 같은 execution의 다음 attempt를 진행한다.

자식 에이전트는 부족한 정보를 결과에 표시하고 부모가 필요한 질문을 취합한다. 모델의 일반 텍스트 질문만으로 input_required 상태를 추측하지 않는다. 권한 부족은 입력으로 자동 승인되지 않는다. 도구·파일·대상 범위 권한 변경은 운영 설정의 별도 책임이다.

대기 응답은 `inputRequest: { id, message, fields, expiresAt }` 형식이며 비밀 값 입력 필드를 첫 출시에서 지원하지 않는다. 만료·중복·잘못된 입력ID·스키마 불일치 응답은 명시적으로 거부한다. 입력 응답에도 중복 방지 키를 사용한다.

### 8.3 접수 순서와 중복 방지

인증 → workspace/소유권 검사 → 동일 키 조회 → 입력·context revision·라우팅 검증 → 실행 스냅샷 생성 → 잠금 안에서 저장 → 접수 응답 순서다. 기록 저장에 실패하면 모델·도구를 실행하거나 접수 성공을 반환하지 않는다.

중복 키의 범위는 `(principalId, workspaceId, operation, idempotencyKey)`다. 본문 해시는 정규화한 의미 필드 전체로 계산하며 JSON 키 순서는 무시한다. 일반 텍스트 공백은 입력 의미를 바꾸지 않도록 보존한다. 같은 키·같은 본문은 기존 execution/결과를 반환하고, 같은 키·다른 본문은 `IDEMPOTENCY_CONFLICT`다. 모델 배정이 나중에 바뀌어도 이미 접수된 요청은 원래 결과를 반환한다.

요청 결과를 반환하기 전에 접수 기록·중복 키·본문 해시를 같은 작업 기록에 저장한다. 조회 인덱스는 재생성 가능해야 한다. 저장 직후 응답 전 프로세스가 종료돼도 동일 요청의 재전송이 새 실행을 만들지 않아야 한다. 첫 출시는 기록을 자동 삭제하지 않아 중복 키의 효력도 기록 보존 기간 동안 유지된다.

context 생성·라우팅 변경·모델 전환의 중복 키와 응답은 해당 context 메타데이터에 저장한다. 실행을 만들지 않는 연산의 재시도를 위해 빈 execution을 만들지 않는다. 중복 키는 1~128자의 출력 가능한 ASCII로 제한하며, 기존 키 재전송도 현재 소유권 검사를 통과해야 한다.

## 9. 상시 대기와 스케줄링

`serve`는 터미널 입력을 기다리지 않는 전경 프로세스다. 현재 HTTP API를 제공하며 A2A 활성 설정은 기동 시 거부한다. API와 A2A를 한 listener에 연결하는 계약은 12절의 후속 목표다. 프로세스의 서비스 상태는 `starting → ready → draining → stopped`이며 개별 execution 상태와 구분한다.

서버는 모델 요청 없이 설정·인증 변수 준비·저장 경로 쓰기·플러그인·복구 기록을 검사한 뒤 ready가 된다. 기본 모델의 키가 없으면 준비 실패다. 선택 모델의 키 부재는 목록에 unavailable로 표시하고 그 모델의 접수만 거부한다. 손상된 저장 기록을 자동 수선하거나 건너뛰며 정상이라고 표시하지 않는다.

한 store에는 writer 프로세스 하나만 허용한다. 같은 store를 연 서버와 로컬 chat이 동시에 실행되면 `STORE_IN_USE`로 거부한다. 서버 실행 중 같은 작업을 보려면 원격 CLI를 사용한다. 기존 작업 잠금도 유지한다.

실행 전체의 소유권 잠금과 짧은 기록 변경 구간을 구분한다. 실행 소유 프로세스 안에서는 접수·이벤트·취소·완료 저장을 작업별 직렬 쓰기 경로로 처리한다. 취소가 기록 잠금을 기다리며 모델 응답 뒤로 밀리거나, 오래된 메모리 사본의 완료 저장이 취소·이벤트를 덮어쓰면 안 된다. 여러 잠금이 필요할 때 순서는 store → context → segment로 고정하며 네트워크·도구 응답을 기다리는 동안 context 변경 잠금을 잡지 않는다.

| 한도 | 기본값 | 적용 |
|---|---:|---|
| 활성 최상위 실행 | 4 | 부모가 자식을 기다리는 동안 포함; 입력 대기는 제외 |
| 접수 대기 실행 | 128 | 초과 시 429. 수락 후 메모리에서 유실시키지 않음 |
| 동시 모델 요청 | 8 | 부모·자식·모든 workspace 합산 |
| 동시 도구 실행 | 8 | 부모·자식 합산. 위임 대기 자체는 슬롯을 점유하지 않음 |
| 한 배치 자식 동시 실행 | 3 | 기존 설정과 동일한 목적; 전역 한도를 우회할 수 없음 |
| 배치 작업 수 | 12 | 기존 한도 유지 |
| 큐 대기 한도 | 5분 | 접수 시 절대 시각 저장; 초과 시 failed |
| 한 execution의 실행 시간 | 15분 | 큐·추가 입력 대기는 제외, attempt 간 누적 |
| 추가 입력 대기 | 24시간 | 요청 시각 기준, 만료 시 failed |
| 종료 유예 | 30초 | 새 접수 중단 후 기존 실행의 마무리 대기 |

한도는 운영 설정으로 조절하되 양의 정수·유효 범위를 검증한다. 입력 대기 실행은 호출자별 최대 32개로 제한한다. 같은 context를 점유한 요청을 추가 접수하지 않으며, 다른 context의 작업은 호출자별 순환과 호출자 내부 접수 순서로 배치한다.

`maxTurns`와 실행 시간은 한 execution의 모든 attempt에 누적한다. 추가 입력으로 한도를 초기화하지 않는다. `idleTimeoutMs`는 실행 중 진행이 없는 시간을 제한하며 queued/input_required에는 적용하지 않는다. 입력 대기 한도에 도달한 실행은 슬롯을 점유한 채 기다리지 않고 `INPUT_WAIT_LIMIT`으로 실패한다.

모델 슬롯은 실제 HTTP 요청 동안만 점유한다. 부모가 `agent_run` 결과를 기다리면서 모델/도구 실행 슬롯까지 잡고 있으면 자식이 시작하지 못할 수 있으므로 반드시 반환한다. 큐에는 기존 런타임의 queued 기록만 넣고 또 다른 authoritative 상태를 만들지 않는다.

SIGTERM은 신규 접수를 중단하고 유예 후 남은 실행에 중단 신호를 보낸다. 서비스 종료로 중단된 실행은 `interrupted`와 사유를 기록한다. 사용자 취소와 구분한다. 대기열과 입력 대기는 보존한다. 다음 시작에서 queued는 스냅샷·현재 권한·기한을 검사한 뒤 처리할 수 있지만, running이던 작업은 interrupted로 표시하고 자동 재실행하지 않는다.

배포 목표는 컨테이너 이미지다. 기동·재시작 정책과 로그 수집·순환은 컨테이너 운영 환경이 담당하고, 에이전트는 foreground 프로세스로 종료 신호를 받아 graceful shutdown과 기록 복구를 수행한다. 컨테이너 종료 유예는 `shutdownGraceMs`에 기록 마무리 여유를 더해 설정한다. 상태 저장소와 보존할 산출물은 컨테이너 교체 후에도 유지되는 볼륨에 둔다. 이미지 내부에 별도 자동 재시작 관리자를 추가하지 않는다.

에이전트의 운영 보강 범위는 모델 호출 없는 readiness/liveness, 권한이 적용된 상태 조회·이벤트, 표준 출력/오류 로그, 디스크 부족·쓰기 실패의 명시적 처리와 장시간 안정성 검증이다. 상태 대시보드 UI는 별도 애플리케이션이 담당한다. 단일 호스트 파일 저장소의 writer 잠금은 유지하며 다중 서버 장애 조치나 외부 효과의 exactly-once 보장으로 설명하지 않는다.

## 10. HTTP API

API 경로는 `/v1`로 시작하고 요청·응답은 JSON이다. 서버 접근은 bearer token을 사용한다. 작업 공간·역할·모델·context 소유권을 모든 조회·쓰기·구독·다운로드에서 확인한다. 존재하지만 볼 수 없는 자원은 404로 응답한다.

별도 대시보드는 아래 상태 조회·실행 목록/상세·SSE를 사용한다. 대시보드 연동도 기존 호출자 권한을 적용한다. 인스턴스 운영 집계나 자원 지표는 현재 API에 포함된 것으로 간주하지 않고 후속 요구에 따라 별도 계약을 정의한다.

| 메서드와 경로 | 동작 |
|---|---|
| `GET /health/live` | 프로세스 생존 확인; 상세 설정 없음 |
| `GET /health/ready` | 준비 완료 200 또는 503; 모델 호출 없음 |
| `GET /v1/workspaces` | 호출자에게 허용된 별칭과 표시 이름 |
| `GET /v1/workspaces/{w}/models` | 접근 가능한 모델과 준비 상태 |
| `GET /v1/workspaces/{w}/roles` | 역할·도구·새 실행의 모델 배정 |
| `POST /v1/workspaces/{w}/contexts` | 역할·초기 모델을 선택한 context 생성 |
| `GET /v1/workspaces/{w}/contexts/{c}` | 문맥 메타데이터·revision·현재 모델·실행 참조 |
| `PATCH /v1/workspaces/{w}/contexts/{c}/routing` | 이후 새 역할 작업에 적용할 배정 변경 |
| `POST /v1/workspaces/{w}/contexts/{c}/model` | 명시적인 모델/추론 수준 전환 |
| `POST /v1/workspaces/{w}/executions` | 새 요청 또는 중단 뒤의 명시적 후속 실행 접수 |
| `GET /v1/workspaces/{w}/executions` | 본인 실행 목록; context·상태·cursor 필터 |
| `GET /v1/workspaces/{w}/executions/{e}` | 상태·결과·모델·사용량·추가 입력 요청 |
| `GET /v1/workspaces/{w}/executions/{e}/events` | SSE 구독·재연결 |
| `POST /v1/workspaces/{w}/executions/{e}/input` | 추가 입력 제공 |
| `POST /v1/workspaces/{w}/executions/{e}/cancel` | 취소 요청 |
| `GET /v1/workspaces/{w}/executions/{e}/artifacts/{a}` | 허용된 산출물 버전 다운로드 |

### 10.1 실행 접수 예시

`POST /v1/workspaces/audit/executions`에 `Idempotency-Key`를 요구한다. context를 이미 지정했다면 현재 revision도 요구한다.

```json
{
  "contextId": "ctx_example",
  "contextRevision": 3,
  "message": "지정한 범위에서 인증 처리 흐름을 분석해줘",
  "artifactIds": []
}
```

context 없이 접수하려면 `role`(기본 assistant)과 선택적 `modelAlias`를 지정한다. 서버는 새 context를 함께 만들고, 같은 중복 키 재전송에는 같은 context를 반환한다. context를 지정한 후속 요청의 역할은 변경할 수 없으며 다른 모델은 전환 API로 선택한다. 중단 뒤 후속 요청은 `continuesExecutionId`를 추가한다.

```json
{
  "executionId": "exec_example",
  "contextId": "ctx_example",
  "contextRevision": 4,
  "status": "queued",
  "role": "assistant",
  "model": { "alias": "general", "provider": "primary", "id": "YOUR_GENERAL_MODEL_ID", "thinking": "off" },
  "routingSource": "workspace-role",
  "reused": false,
  "links": {
    "self": "/v1/workspaces/audit/executions/exec_example",
    "events": "/v1/workspaces/audit/executions/exec_example/events"
  }
}
```

새 접수는 202다. 중복 접수는 기존 실행이 미완료면 202, terminal이면 200과 `reused: true`를 반환한다. context 생성은 201, 메타데이터 변경·모델 전환은 200이다. 실행 결과의 `completed`는 모델 요청 처리 완료일 뿐, 도메인 증거의 확정 상태를 변경하지 않는다.

실행 조회의 `diagnostic`은 기존 terminal event에서 투영한 허용된 `stage`, `errorCode`와 선택적 공급자·검증 메타데이터다. 예: `{ "stage": "model", "errorCode": "MODEL_RESPONSE_INVALID", "providerProtocol": "anthropic", "responseReason": "tool_input_json" }`. `failed`·`rejected`의 마지막 이벤트에 진단이 있을 때만 제공한다. 진행 중·성공·진단이 없는 과거 실행은 `null`이며, 이전 호스트는 필드를 생략할 수 있다. 중간 도구 오류를 최종 실패로 오인하지 않고 원본 예외 본문을 이 필드에 복사하지 않는다. 기존 `error`·SSE·실행 상태와 주체별 조회 권한은 유지한다. 재시작 후에도 같은 저장 이벤트에서 읽으며 별도 진단 원장을 만들지 않는다.

context 생성 본문은 `{ "role": "assistant", "modelAlias": "general" }`이며 두 필드는 생략 가능하다. 모델 호출 없이 `contextId`, `revision: 1`, `role`, 선택 모델과 역할별 덮어쓰기를 반환한다. context 생성에도 `Idempotency-Key`가 필요하다. 명시적 모델 선택은 `allowModelOverride` 권한을 요구한다.

context revision은 실행 접수, 역할 배정 변경, 모델 전환이 저장될 때 1씩 증가한다. 실행 진행·완료·조회만으로 증가하지 않는다. 같은 요청의 재전송은 증가시키지 않는다. 응답의 `contextRevision`은 해당 요청이 확정한 revision이며 이후 변경이 있으면 context 조회로 최신값을 얻는다. 빈 context는 구간을 아직 갖지 않을 수 있고, 첫 실행을 접수할 때 구간을 확정한다.

실행 조회에는 접수 응답 필드와 `segmentId`, 생성/시작/종료 시각, `cancelRequested`, 요청별 사용량·완전성, terminal 결과 또는 오류, `inputRequest`, `artifacts`를 제공한다. 아직 없는 값은 `null` 또는 빈 배열로 표현한다. 내부 파일 경로·원본 journal·비공개 추론은 반환하지 않는다. 목록은 `{ "items": [], "nextCursor": null }` 형식이며 최신 접수 순서, 동률은 ID 순서로 고정한다. cursor는 workspace·호출자·필터에 묶인 불투명 값이다.

API 요청에서 공급자 endpoint·API 키·실행 플러그인·임의 workspace 경로·도구 권한을 받지 않는다. `artifactIds`는 이미 본인 권한으로 등록된 산출물만 참조한다. 원격 URL이나 로컬 파일 경로를 다운로드 입력으로 해석하지 않는다.

### 10.2 수정과 추가 입력

모델 변경 본문은 `{ "modelAlias": "deep", "thinking": "off", "expectedRevision": 3 }`이다. 역할 배정 변경은 `{ "roles": { "verifier": "deep" }, "expectedRevision": 3 }`이며 `null` 값은 context 덮어쓰기 제거다. 두 연산에도 `Idempotency-Key`를 요구한다. 현재 루트 역할의 모델을 배정 변경으로 우회 전환하려 하면 모델 전환 API로 안내한다.

입력 응답은 `{ "inputRequestId": "input_example", "answers": { "scope": "src/auth" } }`다. 본문은 저장된 질문 스키마와 대조한다. 새 attempt를 접수한 경우 202, 중복 응답은 같은 실행을 반환한다. 만료·terminal 실행에 입력하면 409다.

### 10.3 취소

queued 취소는 즉시 cancelled로 저장하며 모델·도구를 호출하지 않는다. running 취소는 `cancelRequested: true`를 기록하고 부모·자식·셸 프로세스 그룹에 중단을 전달한다. 취소 접수 시 202, 중단이 확인된 뒤 cancelled다. 완료와 취소가 경합하면 먼저 저장된 terminal 결과가 우선하며 이를 뒤집지 않는다. 재요청은 동일 결과를 반환한다.

input_required 취소는 질문을 닫고 즉시 cancelled로 저장한다. 취소 본문은 빈 객체이며 `Idempotency-Key`가 필요하다. 이미 terminal인 실행은 200으로 현재 결과를 반환한다. 실제 종료를 확인할 수 없는 도구는 cancelled로 확정하지 않으며, 프로세스 종료·복구 시 interrupted와 효과 불명을 기록한다.

구독 해제·HTTP 연결 종료는 취소 사유가 아니다. 취소 후에도 이미 실행한 도구 효과와 기록은 보존한다.

### 10.4 오류와 크기 제한

오류 응답은 `{ "error": { "code", "message", "retryable", "requestId", "details" } }`다. `details`에는 키·호스트 절대 경로·내부 스택·공급자 내부 응답을 넣지 않는다.

| HTTP | 대표 코드 |
|---:|---|
| 400 | INVALID_REQUEST, UNKNOWN_FIELD |
| 401 | UNAUTHENTICATED |
| 403 | ROLE_NOT_ALLOWED, MODEL_NOT_ALLOWED, MODEL_OVERRIDE_DENIED |
| 404 | NOT_FOUND |
| 409 | CONTEXT_BUSY, REVISION_CONFLICT, IDEMPOTENCY_CONFLICT, MODEL_SWITCH_REQUIRED, INPUT_STATE_CONFLICT |
| 413 | REQUEST_TOO_LARGE |
| 422 | UNKNOWN_MODEL, UNSUPPORTED_THINKING, CONTEXT_INCOMPATIBLE, UNRESOLVED_EFFECTS |
| 429 | QUEUE_FULL, CALLER_LIMIT |
| 503 | NOT_READY, MODEL_UNAVAILABLE, STORE_UNAVAILABLE |

공급자 오류가 접수 뒤 발생하면 execution의 failed 결과로 남기고 조회 자체는 200이다. HTTP 요청 재시도 가능성과 도구 효과 재실행 가능성을 구분한다. 429/503에 Retry-After를 제공할 수 있지만 자동 모델 폴백은 하지 않는다.

기본 제한은 JSON 본문 1MiB, 메시지 100,000자, 목록 50개/최대 100개, 산출물 한 파일 20MiB다. 초과 시 자르지 않고 오류다. 서버 로그에는 식별자·상태·지연·집계 사용량만 기본 기록하고 프롬프트·소스·도구 결과 원문은 넣지 않는다.

## 11. 이벤트와 산출물

첫 출시 SSE는 접수·실행·도구 진행·추가 입력·산출물·종료 이벤트를 제공한다. 글자 단위 모델 출력은 후속 범위이며 스트리밍 지원이라는 표현으로 토큰 실시간 출력을 약속하지 않는다.

이벤트는 `{ sequence, executionId, type, at, data }` 구조다. 유형은 `accepted`, `started`, `tool.started`, `tool.finished`, `input.required`, `input.accepted`, `artifact.available`, `cancel.requested`, `completed`, `failed`, `cancelled`, `interrupted`, `rejected`다. 도구 이벤트는 이름·호출 ID·결과 상태만 포함하고 인자·원문 출력·비공개 추론은 기본 노출하지 않는다.

작업 상태 전이와 공개 이벤트는 같은 `calls[]` 항목에 원자적으로 저장한다. 이벤트를 저장한 뒤 SSE로 내보낸다. 이것은 실행 상태를 중복 관리하는 별도 로그가 아니다. native JSONL은 공급자 메시지와 도구 효과의 근거를 계속 소유한다. 두 기록 사이 중단이 발생하면 효과 기록을 확인해 interrupted로 표시하고, 이벤트 부족을 도구 재실행으로 보완하지 않는다.

SSE ID는 `<executionId>:<sequence>`이며 sequence는 execution별로 증가한다. HTTP API의 `Last-Event-ID` 이후 기록을 순서대로 전송하고 중복 수신은 클라이언트가 ID로 제거한다. 현재 범위를 벗어나거나 다른 실행의 cursor이면 409다. 15초 heartbeat는 모델 호출도 기록 이벤트도 발생시키지 않는다. 느린 구독자의 송신 버퍼가 1MiB를 넘으면 연결을 닫으며, 실행은 계속되고 다시 구독할 수 있다.

이벤트 보관 한도는 execution당 20,000개다. 일반 진행 알림은 합칠 수 있지만 상태 전이·추가 입력·산출물·terminal 기록은 버리지 않는다. 누적 한도에 접근하면 새 모델/도구 실행 전에 `EVENT_LIMIT`으로 종료할 공간을 확보한다. 기존 기록 자동 삭제는 첫 출시에서 지원하지 않는다.

산출물은 지정된 출력 루트 안의 일반 파일을 호스트가 등록할 때만 공개한다. ID·표시 이름·미디어 유형·크기·해시·생성 execution·기존 도메인 증거 참조를 저장한다. 버전 고정 복사본을 보관한 뒤 공개하고, 이후 원본 파일이 수정돼도 이미 공개한 버전을 바꾸지 않는다. 심볼릭 링크·범위 밖 파일·비공개 task/transcript 파일은 등록하지 않는다. A2A와 HTTP는 같은 artifact를 참조한다.

## 12. A2A 수신 계약

이 절은 미구현 목표다. 현재 A2A listener·Agent Card·JSON-RPC 메서드를 제공하지 않으며 `a2a.enabled: true`는 설정 검증에서 거부한다.

첫 구현의 검토 기준은 **A2A 1.0.0 명세의 JSON-RPC 바인딩**으로 고정한다. 최신이라는 이름의 문서 변경을 자동 반영하지 않는다. 프로토콜 형식·필드·열거값·오류 코드는 고정한 공식 정의와 일치시킨다. [A2A 1.0.0 규격](https://a2a-protocol.org/v1.0.0/specification/)

| 표면 | 서비스 연결 |
|---|---|
| `/.well-known/agent-card.json` | 운영자가 정한 기본 workspace의 기능 소개 |
| `/a2a/workspaces/{w}/agent-card.json` | 해당 workspace 카드의 직접 발견 경로 |
| `POST /a2a/workspaces/{w}` | 카드가 알리는 JSON-RPC endpoint |
| `SendMessage`, `SendStreamingMessage` | 공통 submit/provideInput |
| `GetTask`, `ListTasks` | execution 조회와 목록 |
| `CancelTask` | 공통 취소 |
| `SubscribeToTask` | 활성 실행의 진행 구독 |

버전 헤더는 `A2A-Version: 1.0`을 사용한다. 이 인터페이스가 지원하지 않는 버전과 생략 시 구 버전으로 해석되는 요청은 VersionNotSupportedError로 응답한다. capability는 streaming만 활성화하며 push notification과 extended card는 제공하지 않는다. 지원하지 않는 기능은 표준 오류를 반환한다.

`SendMessage`는 `configuration.returnImmediately: true`일 때 접수 후 반환한다. 생략/false면 terminal 또는 입력 대기까지 기다리는 규격을 지킨다. 일반 HTTP API의 항상 비동기 접수 동작을 그대로 강제하지 않는다. 대기 연결 종료·프록시 시간 초과는 작업 취소가 아니다. 이 규칙과 PascalCase 메서드 이름은 위 고정 규격을 따른다.

서비스 context/execution과 A2A context/task의 매핑은 3절을 따른다. terminal task에 추가 메시지를 보내면 표준 오류다. 같은 context의 후속 작업은 새 task다. `input_required`에는 같은 task를 지정한 답변만 허용한다. [A2A 작업 수명주기](https://a2a-protocol.org/v1.0.0/topics/life-of-a-task/)

내부 queued/running/input_required는 각각 제출됨/작업 중/입력 필요에 대응한다. interrupted는 실패 상태와 `PROCESS_INTERRUPTED` 사유로 노출한다. cancelled 철자·나머지 terminal 상태는 공식 열거값으로 변환한다. A2A 구독은 활성 작업에서만 허용하고 완료 후 조회는 GetTask로 처리한다. HTTP API의 과거 SSE 재생 계약을 A2A가 요구한다고 주장하지 않는다. [A2A 스트리밍 안내](https://a2a-protocol.org/v1.0.0/topics/streaming-and-async/)

### 12.1 이 프로젝트의 노출 정책

공개 Agent Card에는 서비스 이름·설명·지원 규격·endpoint·입출력 형식·인증 방식·공개 스킬만 둔다. 내부 프롬프트·모델 키·로컬 경로·작업 목록·대상 소스는 포함하지 않는다. 카드에 표시됐다는 이유로 특정 호출자에게 실행 권한이 생기지 않는다.

첫 출시의 기본 요청 역할은 assistant다. 별도 배정이 필요하면 선택적으로 `metadata["urn:pentest-agent:execution:v1"]`에 `role`, `modelAlias`를 전달한다. 이것은 프로젝트 전용 선택 정보이며 일반 A2A 호출에 필수로 요구하지 않는다. metadata가 없으면 서버 기본 라우팅을 사용하고, 있어도 호출자 권한·모델 변경 규칙을 동일하게 적용한다.

입력은 텍스트를 지원한다. 구조화된 추가 입력 응답은 서버가 제시한 inputRequestId와 답변 데이터에 한정한다. 파일 업로드·외부 URL 자동 읽기·임의 데이터로 도구 실행 지시하기는 첫 출시에서 지원하지 않는다. 결과는 텍스트와 등록 산출물의 인증 필요한 참조를 제공한다.

A2A `messageId`를 공통 중복 방지 키로 사용한다. JSON-RPC `id`는 응답 대응용이며 실행 중복 방지 키로 쓰지 않는다. 추가 입력은 같은 messageId·같은 본문이면 재개하지 않고 기존 결과를 돌려준다. 취소를 확인하지 못했으면 취소 완료를 꾸며내지 않고 표준 오류와 현재 상태를 유지한다.

특정 SDK 도입은 구현 단계에서 1.0 바인딩 지원과 버전을 검증한 뒤 고정한다. 이 문서를 작성했다는 이유만으로 A2A 호환 검증을 완료했다고 표시하지 않는다.

## 13. 저장·복구·기존 기록

기존 `task.json`은 segment와 그 안의 `calls[]`를 계속 소유한다. 새 기능을 쓰는 기록에 version 3을 도입하고, 세션 실행기의 새 형식은 `native-v2`와 journal format version 2로 구분한다. 구 구현이 새 의미를 잘못 읽지 못하게 한다.

새 기록에는 context/소유권, 고정한 라우팅 스냅샷, execution ID, 중복 키·본문 해시, attempt 이력, 공개 이벤트, 산출물 참조, 질문·기한과 terminal 결과를 추가한다. 기존 완료 결과·finding 버전·evidence 참조·사용량 원본을 바꾸지 않는다.

context 메타데이터는 소유권·revision·역할 덮어쓰기·구간 참조를 담는다. 실행 상태의 사본을 두지 않는다. 실행/중복 키 조회 인덱스는 작업 기록으로 재생성한다. 상태 저장은 임시 파일 fsync·rename·가능한 파일시스템의 부모 디렉터리 동기화를 포함하며, 도구 호출은 여전히 효과 전에 journal에 기록한다.

서로 다른 파일의 rename을 하나의 트랜잭션으로 간주하지 않는다. 실행 접수는 context 잠금 안에서 실행 기록에 이전/다음 revision과 context 연결 정보를 먼저 확정한 뒤 context를 갱신한다. 이 사이 중단되면 확정한 실행 기록으로 context 연결·revision을 복원한 후 요청을 받는다. 새 context와 실행을 한 요청으로 만들 때도 같은 접수 ID로 복구한다. 메타데이터만 변경하는 연산은 context 파일 하나에 변경 내용과 중복 응답을 함께 저장한다. 모델 전환은 준비된 구간을 먼저 저장하고 context 파일의 활성 구간 변경을 확정점으로 사용한다.

새 backend는 초기 문맥 주입과 input_required 결과를 명시적으로 지원한다. 현재 `SessionBackend.prepare`/`ExecutionSession.prompt` 계약을 버전이 식별되는 방식으로 확장하고, 단순히 native-v1 binding 검사나 미완료 도구 검사를 제거하지 않는다.

| 기존 기록 | 목표 처리 |
|---|---|
| Pi version 1 | inspect/list 읽기 유지. 자동 재개·이관 없음 |
| native version 2 | 원래 설정으로 기존 재개 지원. 라우팅 정보를 추측해 바꾸지 않음 |
| version 2에서 모델 변경 | 명시적 새 version 3 구간과 출처 연결. 이전 파일은 수정하지 않음 |
| 새 version 3 | 큐·입력 대기·역할별 모델·서비스 식별자 사용 |
| 알 수 없는 버전·깨진 JSONL | 원본 보존, 명시적 오류. 자동 초기화 금지 |

재시작 시 queued는 기한·권한을 확인하고 다시 실행 가능 상태로 둔다. input_required는 같은 질문과 남은 기한을 복원한다. running은 interrupted로 종료하며 같은 요청의 재전송으로 자동 시작하지 않는다. 결과 없는 도구 호출은 효과 불명으로 보존하고 기존 산출물을 확인하는 새로운 후속 요청을 요구한다.

## 14. 권한과 운영 경계

모든 입구의 실제 도구는 호스트 정책·호출자 제한·역할 도구 목록의 교집합이다. 모델 변경은 도구 권한을 늘리지 않는다. API가 허용한 역할만 `agent_list`와 위임에 노출한다. 등록한 workspace라도 기존 보안 스킬의 대상·scope·live 실행 조건은 별도로 지킨다.

서버 상태 디렉터리·설정·자격 증명은 모델 파일 도구의 읽기/쓰기 루트에서 제외한다. 현재처럼 workspace 전체가 읽기 루트인 경우에도 서버/클라이언트 로컬 설정 파일을 명시적으로 차단한다. 실제 환경 파일과 새 서버 설정은 `.gitignore`에 추가하고 예시는 비밀 값 없이 제공한다.

셸을 켜면 OS 사용자 권한으로 실행한다는 기존 한계가 유지된다. HTTP 작업 소유권 검사를 OS 격리라고 설명하지 않는다. 서로 신뢰하지 않는 운영 주체를 한 인스턴스에 수용하거나 원격 사용자에게 셸을 허용하려면 별도 프로세스/컨테이너 격리를 선행해야 한다.

## 15. 구현 순서와 영향받는 계약

아래 표는 최초 구현 계획을 보존한 것이다. CLI·공통 서비스·도구는 구현됐으며 현재 상태는 문서 상단 표를 따른다. 메신저 채널은 이 저장소 범위 밖이고, A2A와 운영 종단 인수는 후속 범위다.

| 단계 | 산출물 | 통과 조건 |
|---|---|---|
| 1. 설정·모델 선택 | 새 설정 검증, 구 설정 정규화, 역할별 resolver | 모델/역할 오류를 호출 전에 거부, 기존 단일 설정 유지 |
| 2. 공통 실행과 기록 | context/execution 매핑, version 3, 접수·중복·입력·취소 | 기존 record·효과 보존, 한 상태 체계, 중단 복구 |
| 2a. 도구와 실행 정책 | 도구 registry, MCP/API 어댑터, 역할/스킬 제한 | 연결·인자·권한·한도 검증, 효과 불명 호출 자동 재실행 0 |
| 3. CLI 복구 | 모델 선택 메뉴·역할 배정·문맥 연결·저장 | 대화 중 선택, 비TTY, 입력 없는 대기 |
| 4. 서버와 API | 인증·큐·한도·상태·SSE·산출물·종료 | 접속과 실행 수명 분리, 재시작 복원, 중복 효과 방지 |
| 5. 외부 채널 | 이 저장소 범위 밖. 17절 경계와 위임 인증 | 외부 어댑터 저장소에서 검증 |
| 6. A2A 수신 | 카드·메서드·형식/상태 변환 | 고정 규격 fixture와 외부 클라이언트 모의 시험 |
| 7. 운영 인수 | CLI→API 접속, 컨테이너·프로세스 관리자 안내 | 모든 진입점의 대기·취소·재접속·장애 시나리오 통과 |

`AgentRuntime.run`의 현재 배치 공통 backend는 작업별 backend 해석을 지원하도록 확장한다. 배치를 모델별로 나눠 각각 동시 실행 제한을 적용해 전체 한도가 커지는 구현은 피한다. `continue`는 저장된 모델 스냅샷을 해석한다. 도메인 역할 이름이나 조직 계층은 런타임에 넣지 않는다.

프로필의 역할·지침·스킬·도구 계약은 유지하고 모델 배정은 운영 설정에 둔다. provider factory의 기존 모의 주입 경로도 모델별 provider registry로 확장하여 실 공급자 없이 여러 모델을 검증한다. 기존 CLI JSON 결과 필드는 유지하고 새 식별자·모델 정보는 추가 필드로 제공한다.

## 16. 검증 목록

| ID | 검증 대상 | 기대 결과 |
|---|---|---|
| CFG-01 | 기존 단일 provider 설정 | 파일 변경 없이 기존 실행 가능 |
| CFG-02 | 알 수 없는 모델·역할·추론 수준·혼합 형식 | 공급자/도구 호출 전 오류 |
| ROUTE-01 | 요청·context·역할·기본값 충돌 | 정의한 우선순위와 routingSource 일치 |
| ROUTE-02 | 서로 다른 모델의 자식 배치 | 선택 정확성, 전체 동시 실행 한도 유지 |
| ROUTE-03 | 접수 뒤 별칭·설정 변경 | 큐·기존 후속 실행의 모델 고정 |
| SWITCH-01 | 같은 공급자의 모델 전환 | UI context 유지, 새 구간, 원본 불변 |
| SWITCH-02 | 공급자 간 텍스트·도구 문맥 전달 | 완결된 쌍 유지, 전용 블록 제외 기록, 효과 재실행 0 |
| SWITCH-03 | 실행 중 전환·불완전 도구·크기 초과 | 조용한 전환/축약 없이 명시적 결과 |
| SWITCH-04 | 구간 연결 저장 중 강제 종료 | 동일 전환 요청의 재시도, 원본·자식 참조 보존 |
| CLI-01 | TTY 선택·취소·검색과 비TTY | 목록/선택 정확성, JSON 오염 없음 |
| CLI-02 | 설정 저장 경합 | 외부 수정 덮어쓰기 없이 CONFIG_CHANGED |
| IDLE-01 | 서버/CLI 대기·상태 조회·모델 목록 | 모의 공급자 요청 0회 |
| INPUT-01 | 추가 입력·중복 답변·만료·재시작 | 같은 execution, 새 attempt, 중복 실행 0 |
| API-01 | API 접수→종료→조회 | 접속 종료가 실행을 취소하지 않음 |
| API-02 | 같은 키/같은 본문 및 다른 본문 | 기존 결과 또는 409, 새 효과 0 |
| API-03 | 기록 저장 직후 응답 전 강제 종료 | 재전송이 같은 execution 참조 |
| API-04 | context revision 경합 | 중복 최상위 실행·잘못된 모델 전환 차단 |
| API-05 | context와 실행 파일 저장 사이 강제 종료 | 연결·revision 복원, 동일 키의 새 실행 0 |
| AUTH-01 | 타 호출자 조회·구독·artifact 접근 | 자원 비노출 |
| AUTH-02 | 임의 endpoint·경로·권한·모델 지정 | 검증 거부, 파일/모델 호출 없음 |
| QUEUE-01 | 큐 포화·만료·복원 | 429 또는 명시적 terminal; 접수 유실 없음 |
| QUEUE-02 | 부모가 자식 완료 대기 | 모델/도구 슬롯 고갈 교착 없음 |
| CANCEL-01 | queued/running/terminal 취소 경합 | 효과·terminal 기록 보존, 취소 완료 오표시 없음 |
| CANCEL-02 | 진행 이벤트와 취소·완료 동시 저장 | 변경 유실 없음, 모델 응답 전 취소 신호 전달 |
| SSE-01 | 재연결·중복·느린 소비자 | 순서 유지, 재조회 가능, 실행 계속 |
| ART-01 | 수정 파일·링크·범위 밖 파일 | 공개 버전 불변, 임의 파일 유출 차단 |
| REC-01 | 모델 요청/도구 실행 중 SIGKILL | interrupted, 사용량 불완전 표시, 자동 replay 없음 |
| REC-02 | Pi v1/native v2 및 손상 기록 | 기존 계약 유지, 암묵적 마이그레이션 없음 |
| A2A-01 | 카드·버전·메서드·JSON 필드·오류 | 고정한 1.0 규격과 일치 |
| A2A-02 | 즉시/대기 응답과 terminal 후속 요청 | HTTP API 의미를 강제하지 않고 표준대로 처리 |
| A2A-03 | messageId 재전송·입력 응답·취소 | 공통 서비스와 동일한 기록·중복 방지 |
| OPS-01 | 종료 유예·writer 중복·디스크 오류 | 준비/종료 상태 정확성, 접수 성공 오표시 없음 |

구현 검증은 로컬 fixture, 루프백 모의 공급자, PTY와 별도 프로세스 강제 종료를 사용한다. 실제 공급자·실제 진단 대상·DB를 자동 테스트 의존성으로 넣지 않는다. 실제 공급자별 모델 기능 검증은 사용자가 선택한 환경에서 별도 인수 항목으로 기록한다.

이 명세 작성 시점의 기존 테스트 82건 통과 이력은 현재 구현의 기준선이며, 위 새 기능의 검증 결과가 아니다. 구현 완료 표시는 해당 단계의 인수 항목을 통과한 뒤 README에 별도로 남긴다.

## 17. 외부 채널 어댑터 경계

메신저 등 외부 채널의 수신·발송 구현은 이 저장소 범위 밖이다. 이 저장소는 어댑터가 사용할 HTTP API(10절), 위임 인증 검증(`packages/agent-protocol/identity`, `agent-host/api/delegated-auth.ts`), 결과 마스킹([민감정보 전달 정책](sensitive-data.md))만 제공한다. 어댑터를 붙일 때 아래 경계를 지킨다.

- **신원**: 외부 신원(플랫폼·설치·테넌트·사용자)을 운영자가 등록한 `principalId`에 연결한다. 표시 이름·메시지 본문에 적힌 ID로 신원을 결정하지 않으며 연결되지 않은 사용자의 실행을 접수하지 않는다. 봇 계정 하나의 넓은 권한을 모든 사용자에게 공유하지 않는다.
- **대화와 소유권**: 대화 연결 키는 신원·대화·스레드와 workspaceId를 포함한다. 같은 방의 사용자 문맥을 자동 합치지 않고, 타인의 실행 조회·취소·추가 답변을 허용하지 않는다.
- **명령**: 어댑터는 접수·입력 답변·상태 조회·취소·새 context 요청만 변환한다. 모델 전환·라우팅 변경을 채널 명령으로 노출하지 않으며, 분류·상태 조회·연결 유지에 모델을 호출하지 않는다. 봇 메시지·편집·삭제·반응 이벤트를 새 업무 지시로 실행하지 않는다.
- **중복과 복구**: 플랫폼 이벤트 ID와 본문 해시로 중복 키를 도출해 `Idempotency-Key`로 전달한다. 수신 확인 전에 입력을 내구성 있게 저장하고, 전달 기록에는 execution 참조만 둔다. 실행 상태·finding·사용량을 복제하지 않는다. 알림 재시도가 진단을 재실행하지 않으며, 실행의 중복 방지와 알림의 exactly-once 전달을 같은 보장으로 설명하지 않는다.
- **게시 범위**: 소스·비밀 값·원본 도구 출력·비공개 추론을 자동 게시하지 않는다. 상세 결과는 인증을 요구하는 API 조회로 제공하고 링크에 토큰을 넣지 않는다. 게시 전 목적지와 호출자 권한을 재검사한다.

## 18. 도구·MCP·외부 API와 패키지 실행 정책

### 18.1 설정의 소유자

패키지는 업무에 필요한 도구와 반복 정책을 선언하고, 운영 설정은 실제 연결과 허용 범위를 제공한다. 호스트가 두 설정을 검증해 공통 Tool 인터페이스에 연결하며, 모델→도구→모델 루프와 호출 기록은 기존 런타임·세션 실행기가 소유한다.

| 위치 | 설정 내용 |
|---|---|
| `packages/*/agents.ts` | 역할의 도구 별칭 목록, 기본 실행 제한 |
| 패키지의 스킬 지침·검증 가능한 정책 파일 | 도구 사용 절차, 필요한 도구, 업무 단계·반려 한도·종료 조건 |
| 운영자가 선택한 workspace 설정 | 도구 별칭과 연결의 매핑, 역할별 제한 조정, 경로·대상·호출 정책 |
| 호스트 운영 설정·환경 변수 | 승인된 실행 파일·서버/API 주소·인증 참조, 전체 상한과 호출자 제한 |

`SKILL.md`에 도구 이름이나 URL을 적는 것만으로 연결·권한이 생기지 않는다. 스킬 정책은 신뢰한 패키지에서 로드해 스키마로 검증하며 원격 문서·도구 응답에서 설정을 추가하지 않는다. 키·토큰은 환경 변수 이름으로 참조하고 패키지·프롬프트·기록에 평문으로 넣지 않는다.

현재 `AgentProfile.execution`으로 역할 기본 제한을 선언하고 `AgentPlugin.extensions`로 역할 전용 tools·guard·connections를 등록한다. 스킬 로더는 같은 디렉터리의 `policy` JSON을 검증한다. 도구 연결·호출/재시도 한도·검토 반려 횟수는 구현됐으며 실제 설정 형식과 제한은 [도구 안내](tools.md)를 따른다.

### 18.2 도구 종류와 연결 설정

| 종류 | 설정 항목 | 실행 방식 |
|---|---|---|
| 내장 도구 | 도구별 활성화, 읽기/쓰기 루트, 셸 허용과 제한 | 기존 파일·셸 도구 사용 |
| 등록한 로컬 도구 | 승인된 실행 파일·인자 템플릿·작업 경로·전달 환경 변수·입출력 스키마 | 셸 문자열 합성 없이 등록한 프로세스 호출 |
| MCP 도구 | 서버 별칭, transport, command/args 또는 URL, 인증 참조, 허용 도구명 | MCP 어댑터가 선택한 서버 도구 호출 |
| 외부 HTTP API | 연결 별칭·base URL·인증 참조, 허용 작업별 method/path·인자/응답 스키마 | 등록한 API 작업을 하나의 도구로 노출 |

모델 공급자 API, 외부에서 우리 에이전트에 지시하는 API, 에이전트가 업무 중 사용하는 외부 API는 설정 영역을 구분한다. 이 절의 외부 HTTP API는 세 번째에 해당한다.

예를 들어 역할은 `scan_local`, `kb_search`, `asset_lookup` 같은 별칭을 요청할 수 있고, 운영자는 이를 로컬 스캐너·MCP 검색 도구·자산 조회 API에 연결한다. 예시 이름은 실제 제공 도구가 아니다. 별칭은 공급자의 함수 도구 이름 제약을 만족하는 짧은 식별자로 검증하고, 원래 서버·도구명·API 작업 ID와의 매핑을 저장한다. 중복 별칭은 오류다.

호스트가 승인한 연결만 workspace가 참조할 수 있다. 실제 허용 목록은 설치된 도구, 호스트·workspace 정책, 호출자 권한, 역할 허용 목록의 교집합이다. 명시적으로 선택한 스킬의 제한은 이를 더 좁힐 수 있으며 도구를 추가로 허용하지 않는다. 필요한 도구가 없으면 접수 전에 사용 불가를 알리며 다른 셸/API로 몰래 대체하지 않는다. 스킬을 읽었다는 이유만으로 실행 중 도구 목록을 바꾸지 않는다.

### 18.3 MCP 범위

현재 MCP 클라이언트는 `2025-11-25` 기준으로 `stdio`와 `Streamable HTTP`, 초기화·버전/기능 확인, `tools/list`와 `tools/call`을 구현했다. 구체적 설정·지원 제한과 로컬 fixture 검증은 [도구 안내](tools.md)를 따른다. [MCP 전송 규격](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [MCP 도구 규격](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

stdio는 운영자가 등록한 명령과 인자로 프로세스를 시작한다. 모든 호스트 환경 변수를 자동 상속하지 않고 필요한 환경만 전달한다. HTTP 연결은 등록한 endpoint와 인증을 사용한다. 초기 인증은 환경 변수 참조 방식으로 한정하고 OAuth가 필요한 서버의 인증 흐름은 별도 범위로 남긴다. 연결·목록 조회는 모델 추론을 일으키지 않는다.

발견된 도구 전체를 자동 허용하지 않는다. 명시적으로 매핑한 도구의 입력 스키마를 검사하고 실행 구간에 정의 해시를 고정한다. 도구 목록·스키마가 바뀌면 기존 구간의 의미를 조용히 변경하지 않는다. 서버가 제공한 읽기 전용·멱등성 같은 힌트를 단독 권한 근거로 신뢰하지 않는다. [MCP 도구 메타데이터](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

첫 버전은 텍스트와 구조화된 JSON 결과를 처리한다. 출력 스키마가 있으면 검증하고 지원하지 않는 스키마 방언·결과 형식은 명시적으로 거부한다. 자원 링크를 자동으로 읽거나 결과를 지침으로 승격하지 않는다. MCP prompts/resources, 서버가 요청하는 sampling·elicitation, task 확장, 구 HTTP+SSE 호환은 이 범위에서 지원한다고 선언하지 않는다. 우리 서비스의 작업 ID와 MCP 세션 ID는 별도로 보존한다.

### 18.4 외부 API와 공통 호출 정책

HTTP 작업은 운영자가 등록한 method·path·인자 매핑으로 구성한다. 모델 입력으로 base URL·인증 헤더·임의 method를 바꾸지 못하게 한다. 경로 인자는 인코딩하고 허용된 대상과 범위를 벗어나는 URL·리디렉션을 거부한다. 내부망 주소는 운영자가 명시적으로 등록한 범위에서만 허용한다. 모델 공급자 키와 업무 API 자격 증명은 공유하지 않는다.

도구별로 `enabled`, `timeoutMs`, `maxConcurrentCalls`, `maxCallsPerExecution`, `maxResultBytes`를 설정한다. 업무 실행·입력 대기 재개 동안 호출 횟수를 누적하고, 전체 실행 제한과 동시 도구 한도를 우회하지 않는다. 인자 검증·권한 검사·호출 전 기록·취소 전달·결과 기록은 내장/MCP/API 도구에 공통 적용한다.

자동 재시도의 기본값은 0이다. 읽기 또는 멱등성이 검토된 작업만 운영자가 재시도 횟수·대상 오류·대기 시간을 명시할 수 있다. 재시도도 호출 한도와 실행 시간에 포함한다. 응답 유실·시간 초과·취소만으로 외부 효과가 없었다고 판단하지 않는다. 효과가 불명인 호출은 보존하고 재시작·재연결 후 자동 재실행하지 않는다.

endpoint·도구 정의·입출력 스키마·권한·호출 정책은 실행 구간에 해시로 고정한다. 결과·오류에 비밀 값이 들어오지 않도록 어댑터별 출력 정책을 적용하고, 토큰·인증 헤더를 로그나 모델 문맥에 넣지 않는다. 모델에는 실제 허용된 도구의 이름·설명·인자 스키마만 제공한다. 공통 호출 정책은 원격 MCP 서버 내부의 파일·셸 동작을 OS 수준에서 격리하는 기능은 아니다.

### 18.5 역할·스킬의 반복 정책

역할 정의는 `execution.maxTurns`, `execution.idleTimeoutMs`, `execution.executionTimeoutMs` 같은 기본 실행 제한을 제안한다. 운영 설정은 역할별 값을 선택하되 호스트 전체 상한을 초과할 수 없다. 명시적 스킬 정책은 추가 제한과 업무 종료 조건을 제공한다. 적용한 값과 근거를 접수 시 고정해 입력 답변·모델 전환·자식 위임으로 한도가 초기화되지 않게 한다. 별도 새 사용자 업무는 새 예산을 가진다.

모델 턴 제한과 업무 반려 횟수는 구분한다. 현재 pen-agent 플레이북의 최대 2회 반려와 독립 verifier의 새 세션 조건은 유지하며, 구조화된 정책과 기존 호출 기록에 연결해 집행하도록 확장한다. 정책 파일의 형식과 원본 도메인 계약의 정확한 매핑은 해당 구현 단계에서 검토하며 새 finding 원장·진단 상태 머신을 만들지 않는다.

한도 도달은 미완료 사유로 남긴다. 모델이 종료했다고 말하거나 반복 한도가 끝났다는 이유로 취약점·검증·발행 상태를 확정하지 않는다. 상시 대기·채널 재연결은 호스트의 수명 관리이며 업무 루프의 반복 횟수에 포함하지 않는다.

### 18.6 인수 기준

| ID | 시나리오 | 기대 결과 |
|---|---|---|
| TOOL-01 | 없는 별칭·중복 별칭·역할/스킬의 미허용 도구 | 모델에 노출하거나 호출하기 전에 오류 |
| TOOL-02 | 스키마 위반·임의 URL/인증·범위 밖 경로 | 외부 호출 전에 거부 |
| TOOL-03 | MCP 도구 목록·스키마 변경 | 새 검증 요구, 기존 구간의 의미 보존 |
| TOOL-04 | API/MCP 응답 유실·취소·프로세스 종료 | 효과 불명 보존, 자동 재실행 0 |
| TOOL-05 | 동시 호출·재시도·추가 입력 | 전체/도구별 한도 유지, 횟수·시간 초기화 없음 |
| TOOL-06 | 연결 자격 증명·출력·로그 | 키·인증 헤더가 패키지·문맥·공개 이벤트에 노출되지 않음 |
| LOOP-01 | 역할/스킬 정책 충돌과 호스트 상한 | 유효 정책 검증, 한도 우회 없음 |
| LOOP-02 | 반려 한도·검증자 재호출·한도 도달 | 반복 횟수 집행, 독립 세션, 미확인 상태 보존 |

검증은 로컬 프로세스·MCP/HTTP fixture로 수행한다. 문서 작성 중 실제 MCP 서버·업무 API·공급자·진단 대상·DB는 호출하지 않는다.
