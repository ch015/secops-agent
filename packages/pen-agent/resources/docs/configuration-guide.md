# CH015 설정 가이드

`ch015.config.json`의 주요 설정 항목과 커스터마이징 방법을 설명합니다.

---

## 기본 설정

```jsonc
{
  "sourceDirectories": ["src", "lib", "app", ...],  // 우선 탐색 디렉토리 (allowlist 아님)
  "codeExtensions": [".ts", ".js", ".py", ...],      // source manifest 확장자 정책
}
```

대상 프로젝트에 맞게 정책을 조정할 수 있습니다. 탐색은 프로젝트 루트까지 포함하며
심볼릭 링크와 공통 제외 디렉토리는 건너뜁니다. AST는 parser 지원 확장자와
`codeExtensions`의 합집합을 조사하므로 확장자 설정이 parser 지원을 활성화하거나
비활성화하지는 않습니다. 상세 범위와 제외 정책은 [분석 계약](analysis-contract.md)을 참조하세요.

## AST 분석 (`ch015.analysisMode`)

기본 모드는 `llm`이며 `ast`는 구조적 근거를 추가하는 선행 분석입니다.
AST 완료는 취약점 확정이나 전체 코드 안전 판정이 아닙니다.

| AST 설정 | 배포 설정 / 미지정 기본값 | 의미 |
|---|---|---|
| `semgrepConfig` | `["p/default", "p/secrets"]` | Semgrep 룰셋; 네트워크 없는 검증은 로컬 룰 파일 사용 |
| `maxDataFlows` | 미지정 / 200 | 구조 흐름과 sink 필터 흐름 각각의 출력 상한 |
| `maxTaintPaths` | 50 | 수집된 보안 흐름에서 우선순위 정렬 후 반환할 후보 상한 |
| `maxSemgrepFindings` | 100 | 반환할 Semgrep 결과 상한 |
| `callGraphDepth` | 6 / 8 | 흐름 탐색 깊이 |
| `maxTraversalSteps` | 미지정 / 50,000 | 두 흐름 탐색 각각의 방문 예산 |
| `timeout` | 120초 | Semgrep 실행 제한; 전체 AST/LLM 파이프라인 제한이 아님 |
| `languages` | 배포 파일 참조 | 현재 호환용 메타데이터; parser 선택 필터가 아님 |
| `fallbackToLlm` | `true` | 미처리 범위를 LLM 분석으로 보완하며 AST 실패/부분 상태 유지 |

`buildAstContext(target, options)`는 대상 루트의 `ch015.config.json`을 읽습니다.
위 수치·룰셋은 대상 AST 설정 → API 옵션 → builder 기본값 순서입니다.
`batchSize` 기본값은 500이며 전체 지원 파일을 나누어 처리합니다. `maxFiles`는 선택적인 전체 파일 예산으로 API 또는 대상 AST 설정에서 지정합니다. 생략하면 총 파일 수를 제한하지 않습니다. 두 옵션은 명시적인 API 값이 우선합니다.
`semgrep: false`도 API 전용 옵션으로 명시적 Tree-sitter-only 분석을 선택합니다.
runner의 폴백은 runner 옵션 또는 플러그인 설정에서 결정되며 대상 설정의 자동 적용을 가정하지 마세요.
CLI 자체는 LLM 폴백을 실행하지 않습니다.

미설치 Semgrep, 파싱 복구, 미지원/미처리 파일, 탐색·출력 제한은 `analysis_health`에
반영됩니다. `complete`만 성공이며 `partial`/`failed`는 정상 반환 시 생성한 산출물을
보존하면서 구조화 상태와 후속 작업으로 보고합니다. CLI exit 0을 분석 완료로 해석하지 마세요. [설치·실행 예제](ast-mode-setup.md)를 참조하세요.

---

## 예산 제한 (`ch015.limits`)

| 설정 | 기본값 | 설명 |
|------|--------|------|
| `max_session_tokens` | 2,000,000 | 세션당 최대 토큰 사용량 |
| `cost_limit_usd` | 30.0 | 세션당 최대 비용 (USD) |
| `max_agent_depth` | 5 | 중첩 에이전트 최대 깊이 |
| `max_feedback_iterations` | 2 | VA-Verifier 피드백 루프 최대 횟수 (예산 상한) |
| `max_objection_cycles` | 2 | Verifier 이의 제기 최대 횟수 |
| `warn_threshold_ratio` | 0.8 | 예산 80% 도달 시 경고 |
| `abort_threshold_ratio` | 1.0 | 예산 100% 도달 시 세션 중단 |

### 도구별 호출 제한 (`per_tool_budget`)

```jsonc
{
  "Read": 500,    // 파일 읽기
  "Grep": 300,    // 코드 검색
  "Glob": 200,    // 파일 탐색
  "Bash": 100,    // 셸 명령
  "Agent": 64     // 하위 에이전트 생성
}
```

`per_tool_budget: {}`는 도구 호출 횟수 상한을 해제하며 호출·토큰·비용 집계는 계속한다.
다른 실행에 영향을 주지 않으려면 `ch015.limits.by_engagement`에 정확한 engagement
실제 절대 경로(`realpath` 기준)를 키로 두고 예산 설정만 재정의한다. 예:
`"by_engagement": { "/absolute/run/engagement": { "per_tool_budget": {} } }`.
토큰·비용 제한은 별도이며, 각각 `max_session_tokens: 0`, `cost_limit_usd: 0`으로 해제한다.

---

## Finding 제외 카테고리 (`excludeCategories`)

특정 유형의 Finding을 보고서에서 제외합니다. 분석은 수행하되 보고하지 않습니다.

| 설정 | 기본값 | 설명 |
|------|--------|------|
| `dos` | `true` | DoS/가용성 관련 Finding 제외 (A8 분석은 수행) |
| `internalTls` | `true` | 내부 서비스 간 TLS 미적용 제외 (VPC 암호화 대체). 외부 통신은 제외 대상 아님 |
| `configMistake` | `true` | 현재 안전하나 설정 변경 시 취약해질 수 있는 항목을 INFO로 분류 |

`configMistake`의 예외: 외부 활성화 경로(환경변수 주입, API 토글)가 있거나 단일 설정으로 보안 전면 무력화 가능한 경우 원래 심각도 유지.

---

## 에이전트 모델 라우팅 (`agentModel`)

설치형 Claude/Codex 네이티브 실행은 이 legacy 라우팅을 자동 적용하지 않는다.
기본 `inherit`로 사용자 호스트 모델을 유지한다. 명시적 모델 선택만 root prepare의 `model`에
전달하며 요청 모델과 호스트가 보고한 실제 모델은 구분한다. 아래 맵은 legacy 절차의
설정 예시이며 `harness/exec/runner.js`가 모델 호출을 수행한다는 뜻은 아니다.
gpt-5.5 또는 Claude Opus 4.6/4.8의 접근 권한·모델 강제 설정·제공자 정책은 호스트에서 확인한다.
모델 전환으로 권한 오류/정책 거부를 자동 우회하지 않는다.

```jsonc
// legacy/harness 설정 발췌 — native 실행은 호스트 모델 inherit 우선
{
  "default": "opus",
  "costOptimized": false,      // true로 변경 시 아래 routing 적용 (false면 모든 Tier가 default 모델)
  "routing": {
    "tier0_scanner": "haiku",
    "tier1_va": "sonnet",
    "tier1_verify": "sonnet",
    "tier2_deep": "opus",
    "tier2_pentest": "opus"
  }
}
```

| 모드 | Tier 0 (스캔) | Tier 1 (VA/Verify) | Tier 2 (Deep/Pentest) |
|------|--------------|--------------------|-----------------------|
| 기본 | Opus | Opus | Opus |
| 비용 최적화 | Haiku | Sonnet | Opus |

---

## Native 실행 모드 (`runtime.executionMode`)

현재 배포 설정은 `ch015.runtime.executionMode: "observe"`다. root prepare의 명시적
`execution_mode` → 설정값 순으로 적용하며, 키가 아예 없는 과거 설정의 폴백만 strict다.
이미 바인딩된 engagement는 원래 모드를 유지하고 자식이 바꿀 수 없다.

observe는 훅 증거/훅 측 식별 정보 부재를 `native/observations`에 남기고 능동 helper로
계속한다. 실제 도구 세션 ID 부재, 신원 충돌, 범위/권한 위반, R0.5/발행 게이트 실패를
무시하지 않는다. strict가 필요하면 새 engagement의 root prepare에 명시한다.
이 설정은 `/hooks` 신뢰나 샌드박스·제공자 정책을 수정하지 않는다.

## 차원 병렬 분석 (`dimensionParallelism`)

8대 보안 아키텍처 차원(A1~A8)을 병렬로 분석하는 설정입니다.

| 설정 | 기본값 | 설명 |
|------|--------|------|
| `enabled` | `true` | 병렬 분석 활성화 |
| `mode` | `"grouped"` | `sequential` (순차) / `grouped` (4개 병렬) / `full` (8개 병렬) |
| `min_source_files` | 50 | 기본 스캔의 유효 파일 수 기준; 아래 최소 LOC와 함께 충족해야 파일 수에 따른 병렬화 |
| `min_loc_for_file_parallelism` | 10000 | 파일 수만 많고 분석 분량이 작은 프로젝트의 불필요한 병렬화 방지 |
| `max_loc_sequential` | 30000 | 유효 LOC가 이 값 이상이면 파일 수와 무관하게 병렬화 |
| `max_large_files_sequential` | 5 | 유효 LOC 1000 이상 파일이 이 개수 이상이면 병렬화 |

위 키는 `dimensionParallelism` 바로 아래에 둡니다. `agent-plan init`은 llm/ast 모두에서
모델 호출 없이 역할별 분량을 계산하고 `source_manifest.workload`와 `fanout_decision.workload`에
근거를 저장합니다. 분류별 가중치와 보수적 처리 규칙은 [Scanner contract](scanner-contract.md#default-workload-scan)에 있습니다.
이는 점검 범위나 토큰 예산을 줄이는 설정이 아닙니다. 기존 실행은 저장된 정책을 유지합니다.

병렬 분석 후 차원 간 교차 검증은 VA 스킬 프로토콜의 고정 동작이며, 별도 설정 키가 없습니다.

### 그룹 구성

| 그룹 | 차원 | 이유 |
|------|------|------|
| auth | A1 + A2 | 인증↔인가 상호참조 집약 |
| data | A3 + A4 | 데이터 흐름↔입출력 경계 연속 |
| config | A5 + A6 | 시크릿/설정↔의존성 동일 배포 맥락 |
| availability | A7 + A8 | 에러/관찰↔리소스/가용성 운영 관점 |

---

## Recon 캐시 (`reconCache`)

```jsonc
{
  "enabled": true,
  "ttl_days": 7,                    // 캐시 유효 기간
  "cache_dir": null                 // 기본 저장 위치 자동 선택
}
```

새 실행의 캐시는 `engagement/state.db`의 `cache/recon/` 논리 경로를 사용합니다.
독립 cache CLI의 기본 캐시는 `~/.pentester/.cache/recon/`에 있으며 명시적 기존 경로 설정은 유지합니다.
신규 보고서는 `reportOutputDir` 대신 실행의 `report_dir`에 발행합니다.

자동 무효화 트리거(`package.json`, `go.mod`, `requirements.txt`, `Dockerfile` 등
매니페스트 파일 해시 변경)는 `lib/ch015/recon-cache.js`에 하드코딩되어 있으며,
설정 파일로 변경할 수 없습니다.

이는 의존성/빌드 매니페스트 기준 캐시입니다. 새 `source_manifest.json` v2의
`source_content_hashes`는 같은 LOC/HEAD에서 발생한 소스 변경도 드러내지만,
이 해시가 Recon 캐시를 자동 무효화하도록 연결된 것은 아닙니다.
코드 변경 후 이전 공격 표면을 재사용하기 전에 소스 버전과 범위를 다시 확인하세요.

CLI 명령:

- `npm run cache:list` — 캐시 목록 조회
- `npm run cache:check` — 캐시 유효성 검사
- `npm run cache:prune` — 만료 캐시 정리
- `npm run cache:invalidate` — 전체 캐시 무효화

---

## 스코어링 (`scoring`)

### BIS (Business Impact Score) 계산

```
Score = 100 - (CRITICAL × 25 + HIGH × 10 + MEDIUM × 3 + LOW × 1)
```

### Pass 조건 (모두 충족해야 함)

| 조건 | 기준 |
|------|------|
| Score | ≥ 85 |
| CRITICAL | 0건 |
| HIGH | ≤ 2건 |
| CVSS 9.0+ | 0건 |

점수는 확정 Finding의 집계 결과입니다. 분석 누락, Pending 후보, 미검증 운영 조건을
상쇄하지 않으므로 분석 상태와 잔여 검증 과제를 함께 보고해야 합니다.

---

## 프로젝트 레벨 자동 감지 (`projectLevel`)

프로젝트 특성에 따라 자동으로 분석 깊이를 결정합니다.

| 레벨 | 감지 조건 | 적용 표준 | 분석 깊이 |
|------|----------|----------|----------|
| `regulated` | hipaa, pci-dss, gdpr, sox 등 | OWASP Top 10 + API Top 10 + Secure Coding + NIST 800-53 | exhaustive |
| `standard` | supabase, firebase, auth, payment 등 | OWASP Top 10 + API Top 10 + Secure Coding | deep |
| `basic` | 기본값 | OWASP Top 10 | standard |

---

## 피드백 루프 (`feedbackLoop`)

VA와 Verifier 간 피드백 루프 설정입니다. `ch015.config.json` 최상위 `feedbackLoop` 키입니다.

```jsonc
{
  "max_iterations": 2,              // 프로토콜 기본 반복 횟수
  "convergence_threshold": 5,       // 가중 이의 점수 합계가 이 값 이하면 수렴
  "objection_weights": {
    "false_positive": 3,            // 오탐 — 가장 높은 가중치
    "severity_dispute": 2,
    "severity_overstatement": 2,
    "severity_understatement": 2,
    "evidence_insufficient": 2,
    "evidence_gap": 2,
    "dependency_issue": 2,
    "missing_finding": 1            // 미탐 — 가장 낮은 가중치
  }
}
```

`max_iterations`와 `limits.max_feedback_iterations`의 배포 기본값은 모두 2입니다.
추가 라운드는 명시적 지시뿐 아니라 프로토콜·예산 상한 모두와 정합해야 합니다.

---

## 외부 연동 (`integrations`)

워크플로 설정의 `integrations.enabled` 기본값은 false다.
MCP 서버 등록은 이 값과 별개로 설치기가 결정한다: `--with-mcp`로 명시하거나
설치 프로세스에 `MCP_SLACK_BOT_TOKEN`이 있으면 등록하며 `--without-mcp`로 끈다.
등록 성공은 인증·연결 성공이나 외부 쓰기 승인까지 의미하지 않는다.

### 활성화 방법

1. `.env.example`의 필요한 자격증명을 호스트 실행 환경에 전달한다.
   MCP 서버는 `process.env`를 읽으며 임의의 `.env` 파일을 자동 로드하지 않는다.
2. `./install.sh --claude --with-mcp` 또는 `--codex --with-mcp`로 등록하고 새 세션을 연다.
3. 워크플로의 연동 설정과 목적지를 확인하고 실제 메시지·티켓·페이지 쓰기는 승인 범위에서만 수행한다.
   `integrations.enabled` 변경만으로 서버가 등록되거나 티켓이 자동 생성되지는 않는다.

### 환경변수 목록

> Jira·Confluence는 단일 Atlassian 인스턴스 자격증명(`MCP_ATLASSIAN_*`)을 공유한다.
> 코드 기준은 `mcp-server/config.js`·`.env.example`.

| 서비스 | 환경변수 | 용도 |
|--------|---------|------|
| Atlassian (공통) | `MCP_ATLASSIAN_URL` | Atlassian 인스턴스 URL (Jira/Confluence 공통) |
| Atlassian (공통) | `MCP_ATLASSIAN_USERNAME` | 인증 계정 이메일 |
| Atlassian (공통) | `MCP_ATLASSIAN_API_TOKEN` | API 토큰 |
| Jira | `MCP_JIRA_PROJECT` | 프로젝트 키 |
| Confluence | `MCP_CONFLUENCE_SPACE` | Space 키 |
| Confluence | `MCP_CONFLUENCE_PARENT_ID` | 상위 페이지 ID |
| Slack | `MCP_SLACK_BOT_TOKEN` | Bot 토큰 (필수) |
| Slack | `MCP_SLACK_TEAM_ID` | Workspace ID (선택 — 현재 MCP 서버가 소비하지 않음) |
| Slack | `MCP_SLACK_CHANNEL` | 보안팀 채널 |
| Slack | `MCP_SLACK_DEV_CHANNEL` | 개발팀 채널 |

### Jira 설정

- 워크플로가 승인된 티켓 생성을 수행할 때 기본 최소 심각도는 HIGH
- 중복 체크: `findingId`로 기존 이슈 확인
- 라벨: `ch015`, `security-finding`

### Slack 설정

- CRITICAL/HIGH Finding 알림
- Confluence 링크 및 보고서 파일 첨부

---

## 권한 설정 (`permissions`)

**제거됨.** `ch015.config.json`의 `permissions` 블록은 어떤 코드도 소비하지 않는
정보성 선언이어서 삭제되었습니다. 실제 권한·샌드박스·승인 정책은 선택한
Claude/Codex 호스트가 관리합니다. 설치기나 observe 설정은 이를 확대하지 않습니다.
