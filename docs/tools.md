# 등록 도구 설정

workspace 설정의 `connections`는 운영자가 승인한 연결, `tools`는 모델에 노출할 별칭이다. 역할의 `tools` 목록과 호출자 제한을 함께 적용한다. 스킬 문서에 URL을 적는 것만으로 연결을 추가하지 않는다.

코드 검증이 필요한 도메인은 `AgentPlugin.extensions`의 역할 전용 도구와 native session guard를 사용할 수 있다. 전용 도구의 승인된 연결 선택과 고정된 경로·요청 변환은 패키지/호스트 어댑터가 소유한다. 해당 도구를 전역 `tools` 별칭으로 중복 등록하지 않는다. 부모는 해당 역할에 위임하며 전용 도구를 직접 호출할 수 없다.

기존 단일 모델 설정과 `schemaVersion: 2` 양쪽에 아래 필드를 추가할 수 있다. 예시는 연결 구조를 보여 주며 외부 연결은 기본 비활성이다.

```json
{
  "connections": {
    "printer": { "kind": "local", "command": "/usr/bin/printf", "args": ["%s"] },
    "knowledge": { "kind": "mcp-http", "url": "http://127.0.0.1:8801/mcp", "bearerTokenEnv": "KNOWLEDGE_MCP_TOKEN" },
    "inventory": { "kind": "http", "url": "https://inventory.example.invalid/api/", "bearerTokenEnv": "INVENTORY_API_TOKEN" }
  },
  "tools": {
    "read": { "kind": "builtin", "maxCallsPerExecution": 100 },
    "print_text": {
      "kind": "local", "connection": "printer", "description": "입력한 문자를 출력한다.",
      "inputSchema": { "type": "object", "additionalProperties": false, "properties": { "text": { "type": "string", "maxLength": 1000 } }, "required": ["text"] },
      "args": [{ "arg": "text" }], "timeoutMs": 5000, "maxResultBytes": 8000
    },
    "kb_search": { "kind": "mcp", "connection": "knowledge", "tool": "search", "enabled": false },
    "asset_lookup": {
      "kind": "http", "connection": "inventory", "enabled": false,
      "description": "등록한 자산 ID를 조회한다.", "method": "GET", "path": "assets/{id}",
      "inputSchema": { "type": "object", "additionalProperties": false, "properties": { "id": { "type": "string", "pattern": "^[A-Za-z0-9_-]+$" } }, "required": ["id"] },
      "outputFields": ["id", "name", "status"]
    }
  }
}
```

로컬 명령은 절대 경로와 인자 배열을 사용하고 셸 문자열로 합성하지 않는다. `env: { "자식_변수": "호스트_환경변수_이름" }`에 등록한 값만 기본 PATH·LANG 외에 전달한다. `stdinJson: true`이면 검증한 인자를 표준 입력의 JSON 한 줄로 전달한다. `outputSchema`를 지정하면 표준 출력은 해당 스키마의 JSON이어야 한다. 프로세스 자체의 파일 접근은 OS 사용자 권한이므로 필요한 경로·대상 제한을 해당 도구와 인자 스키마에 설정해야 한다.

HTTP 작업의 `path`는 base URL 아래의 상대 경로다. `{필드}`는 인코딩되고, `query`는 쿼리 이름→입력 필드, `bodyFields`는 JSON 본문에 전달할 필드다. 모델은 method·base URL·인증을 바꿀 수 없다. 리디렉션은 거부한다. `outputSchema`는 전체 응답을 검증하고 `outputFields`는 모델에 반환할 최상위 필드를 선택한다. 설정한 인증 값과 그 인코딩은 결과·오류에서 가린다. native 세션의 모델 전달 및 외부 표시에는 [공통 민감정보 마스킹](sensitive-data.md)도 적용한다. 원격 시스템의 모든 민감 데이터를 자동 식별하는 기능은 아니다.

MCP는 `mcp-stdio`와 `mcp-http`를 지원한다. stdio는 `local`과 같은 command/args/cwd/env 형식이다. 2025-11-25 초기화와 도구 목록 페이지 조회·호출만 사용한다. 명시적으로 매핑한 도구만 노출하고, 스키마·설명이 바뀌면 기존 구간에서 호출을 거부한다. sampling·elicitation·resources·task 확장은 사용하지 않는다. 텍스트와 구조화된 JSON 결과만 처리한다. 프로토콜 기준은 [전송 규격](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [수명주기](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), [도구 규격](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)이다.

공통 기본값은 제한 시간 60초, 도구별 동시 호출 4개, 한 실행의 호출 1000회, 결과 64000바이트다. `timeoutMs`, `maxConcurrentCalls`, `maxCallsPerExecution`, `maxResultBytes`로 낮추거나 조절할 수 있다. 서버 전체 제한과 역할/스킬 제한도 적용한다. 입력 대기 재개로 호출 횟수를 초기화하지 않는다.

자동 재시도 기본값은 0이다. 운영자가 멱등성을 검토한 도구만 `retry: { "reviewedIdempotent": true, "maxRetries": 1, "delayMs": 1000, "errorCodes": ["HTTP_503"] }`처럼 명시할 수 있다. 재시도도 호출 한도에 포함된다. 응답 유실·중단·취소에서 발생한 외부 효과는 임의로 없다고 판단하지 않으며, 프로세스 복구가 이전 호출을 자동 재실행하지 않는다.

스킬의 frontmatter에 `policy: policy.json`을 선언하면 같은 디렉터리의 검증 가능한 정책을 로드한다. 예를 들어 `{"version":1,"requiredTools":["read"],"allowedTools":["read"],"execution":{"maxTurns":10}}`은 도구를 read로 제한하고 10턴 상한을 적용한다. 명시적인 `/skill:이름` 호출 때 적용하며, 이미 업무를 수행한 context의 정책을 바꾸려면 새 context를 사용한다. 필수 도구·역할이 허용되지 않으면 모델 호출 전에 거부한다.

`review`는 `producerRole`, `reviewerRole`, `maxRejections`, `maxInitialTasks`를 선언한다. 지정한 두 역할은 `agent_run`의 `reviewRound`(초기 0, 반려 1부터)를 사용하며 `agent_continue`로 독립 검토를 대신할 수 없다. 횟수는 부모 execution에 연결된 기존 자식 기록에서 계산한다. `pen-agent`에는 원본 계약에 맞춰 반려 2회 정책을 적용했다. 이 제어가 finding 검증·발행 상태를 변경하지는 않는다.

검증은 로컬 프로세스와 루프백 HTTP/MCP fixture로 수행했다. 실제 MCP·업무 API·모델 공급자를 호출하지 않았다.
