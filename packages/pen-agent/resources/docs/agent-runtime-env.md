# Agent Runtime Environment Variables

> 에이전트 오케스트레이션·훅·예산 추적에서 사용되는 `AGENT_*` 런타임
> 환경변수 정의 문서. 이 변수들은 **사용자가 `.env`에 값을 채우지 않으며**,
> 설치형 native binding/gate adapter 또는 legacy harness와
> `hooks/agent-wrapper.js`가 호출 범위에 맞게 전달한다.
>
> MCP 서버 통합 환경변수(Atlassian/Slack 자격증명 등 `MCP_*`)는 `.env.example`
> 참조. MCP 서버가 읽는 `AGENT_*` 변수는 `AGENT_REPORTS_DIR` 하나뿐이며
> (파일 업로드 샌드박스 루트), 이는 agent가 생성한 결과물을 MCP가 소비하는
> **공유 자원**이기 때문이다.
>
> **네이밍 규칙**:
>  - `MCP_` 프리픽스 → MCP 서버가 소비하는 외부 통합 자격증명·목적지
>  - `AGENT_` 프리픽스 → 에이전트/훅 런타임 (engagement/phase/finding 스코프)
>  - `AGENT_REPORTS_DIR` → 양쪽 교집합 (native helper는 실행별 report 경로, MCP는 시작 시 설정한 업로드 범위)
>  - `CH015_STATE_HOME` → 분석 저장 루트 override (기본 `~/.pentester`, 바인딩 후 해당 실행 값 전파)

---

## 변수 정의

설치형 native 세션에서 아래 값은 바인딩된 역할/범위에서 helper가 프로세스별로 주입한다.
프롬프트나 과거 shell export만으로 호스트 훅 환경이 설정된다고 가정하지 않는다.
`runtime.executionMode`는 [설정 가이드](configuration-guide.md#native-실행-모드-runtimeexecutionmode)를 따른다.

AST v2/manifest v2/후보 reasoning v3은 새로운 `AGENT_*` 환경변수가 아니라 산출물 계약이다.
`ast_context_path`로 공유된 파일의 `analysis_health`, `source_inventory`, `evidence_packets`와
manifest 내용 해시를 읽어 상태·범위를 전달한다. Partial/failed는 기본 성공 처리하지 않으며
명시적 폴백에서도 원래 상태를 보존한다. 상세는 [분석 계약](analysis-contract.md)을 따른다.

설치 스크립트는 이 문서와 연결된 분석/설정/설치 가이드를 명시적 runtime 문서 목록으로 배포한다.
고정 스냅샷 설치본은 소스 수정 후 호스트별 재설치와 새 세션이 필요하다.

### 분석 저장 위치

| 변수 | 값 / 생명주기 | Setter | Consumer |
|------|--------------|--------|----------|
| `CH015_STATE_HOME` | 기본 `~/.pentester`; 새 실행 생성 시 지정 가능 | 사용자 또는 바인딩된 실행의 `storage_root` | run 경로 할당, native helper와 하위 프로세스 |
| `CH015_EXECUTION_DIR` | 바인딩된 Claude/Codex 실행 위치의 절대경로 | native environment adapter | helper/하위 프로세스 실행 위치 |
| `PROJECT_DIR` | `--target` 점검 대상의 절대경로 | native environment adapter | 소스 읽기, 목록, 점검 범위 |
| `AGENT_REPORTS_DIR` | 바인딩한 실행의 `report/` 절대경로 | native environment adapter | 발행 helper, 이 값으로 시작한 MCP의 업로드 범위 |

바인딩 후에는 실행에 저장된 루트를 사용한다. 새 실행의 engagement 산출물은
`state.db`의 논리 경로이므로 일반 파일 읽기/쓰기 대신 state/source helper로 접근한다.
실제 최종 보고서는 `report/`에 발행한다. 기존 파일 engagement는 호환 경로를 유지한다.
저장 구조·백업·복구는 [분석 저장소](analysis-storage.md)를 따른다.

### Engagement 컨텍스트

| 변수 | 타입 | 생명주기 | Setter | Consumer |
|------|------|---------|--------|---------|
| `AGENT_ENGAGEMENT_DIR` | 경로 | engagement 전체 | offsec-lead (engagement 시작 시) | `hooks/verify-invariants.js`, `hooks/budget-tracker.js`, `hooks/post-phase.js` |
| `AGENT_ENGAGEMENT_ID` | 문자열 | engagement 전체 | offsec-lead | `hooks/post-phase.js` (로그 라벨) |

### 에이전트 식별 (Invariant 판정 기준)

| 변수 | 값 | 생명주기 | Setter | Consumer |
|------|-----|---------|--------|---------|
| `AGENT_ROLE` | `va-auditor` \| `verifier` \| `pentester` \| `redteam` \| `ciso` \| `offsec-lead` | sub-agent 호출 범위 | offsec-lead/harness가 hook payload/env 또는 프롬프트 컨텍스트로 전달 | `hooks/verify-invariants.js`, `hooks/pre-tool-use.js` |
| `AGENT_VERIFY_ROUND` | ordinal 문자열 (`1st`, `2nd`, `3rd` 등) | Verifier 세션 동안 | Lead가 지정, native binding이 주입 | `hooks/verify-invariants.js` (round/group별 02a 완료 검사) |
| `AGENT_VERIFY_GROUP` | 그룹 ID (예: `auth`) | Verifier 세션 | Lead/harness | PreToolUse가 payload.env → top-level → verify_group → process.env 순으로 전달; 해당 그룹의 02a 사용 |
| `AGENT_PHASE` | `recon` \| `va` \| `verify` \| `pentest` \| `redteam` \| `convergence` | Phase 단위 | offsec-lead | `hooks/post-phase.js` (로그), `hooks/agent-wrapper.js` |

### Phase 델타 (post-phase 훅·예산 집계)

모든 Phase 로그는 명시한 engagement의 `phase_log.jsonl`에 기록한다.
설치 패키지의 `harness/eval/reports`는 실행 로그 저장소가 아니다.
`agent-wrapper`는 사용량을 budget-tracker에 반영하므로 같은 델타를 별도로 다시 더하지 않는다.
사용량 누락은 `usage_status: unknown`, 비용 누락은 `cost_status: unknown`, 호출 원장의 비용은 null이다.
모델 무관 $15/M-token 추정을 제거했다. 예산 숫자는 알려진 값의 누계이며
`usage_incomplete`/`cost_incomplete`가 있으면 실제 총액/총토큰 또는 무료라는 뜻이 아니다.
`requested_model`과 호스트에서 받은 `host_model`을 구분해 전달한다. 호스트 값이 없으면 실제 모델은 unknown이다.
예산 초과로 종료하기 전에 `phase_state.json`을 저장하므로 이미 끝난 Phase가 유실되지 않는다.
실패·차단·미확인 호출은 완료 Phase로 기록하지 않는다. `completed_phases`는 완료를 보고한
개별 호출의 Phase 목록이며, 전체 그룹 완료·증거 검증·보고서 승인 여부는 별도 게이트가 판정한다.
손상된 상태 파일이나 갱신 실패는 비정상 종료하며 기존 예산을 0으로 초기화하지 않는다.

| 변수 | 타입 | 생명주기 | Setter | Consumer |
|------|------|---------|--------|---------|
| `AGENT_PHASE_STATUS` | `completed` / `failed` / `blocked` / `unknown` 등 | 호출 결과 1회 | wrapper/harness | post-phase 완료 기록 (미설정은 unknown) |
| `AGENT_USAGE_STATUS` | `reported` / `unknown` | 호출 결과 1회 | wrapper | post-phase 로그 |
| `AGENT_COST_STATUS` | `reported` / `unknown` | 호출 결과 1회 | wrapper | post-phase/예산 완전성 표시 |
| `AGENT_PHASE_TOKENS` | 정수 | Phase 종료 시점 1회 | `hooks/agent-wrapper.js` | `hooks/post-phase.js` → `hooks/budget-tracker.js` |
| `AGENT_PHASE_COST_USD` | 소수 | Phase 종료 시점 1회 | `hooks/agent-wrapper.js` | `hooks/post-phase.js` → `hooks/budget-tracker.js` |
| `AGENT_FINDING_COUNT` | 정수 | Phase 종료 시점 1회 | `hooks/agent-wrapper.js` | `hooks/post-phase.js` (로그) |
| `AGENT_EVIDENCE_COUNT` | 정수 | Phase 종료 시점 1회 | `hooks/agent-wrapper.js` | `hooks/post-phase.js` (로그) |
| `AGENT_HALLUCINATION_COUNT` | 정수 | Phase 종료 시점 1회 | `hooks/agent-wrapper.js` | `hooks/post-phase.js` (할루시네이션 비율 경고) |

### 디버그/테스트 플래그

| 변수 | 값 | 생명주기 | Setter | Consumer |
|------|-----|---------|--------|---------|
| `CH015_AGENT_WRAPPER_ALLOW_MISSING_ENGAGEMENT` | `1` (그 외 미설정) | 수동 디버깅/테스트 세션 | 사용자 (수동 export) | `hooks/agent-wrapper.js` — engagement_dir 없이 호출될 때 `1`이면 exit 0(skip 허용), 아니면 exit 1(fail-closed) |
| `CH015_REPORT_GATE` | `off` \| `strict` (그 외 미설정 = 기본 동작) | 세션/디버깅 범위 | 사용자 (수동 export) | `hooks/report-gate-hook.js` — `off`: 게이트 전체 비활성(우회, 비권장). `strict`: 약한 보고서 이름의 산출물 미발견도 차단(exit 2). 게이트 자체 오류·손상 ledger/plan/classification은 기본값에서도 차단. 미설정: 산출물 발견 시 검증·차단, 미발견 시 경고 후 통과(단, FINAL_REPORT_RE 매칭 최종 보고서는 fail-closed 차단) |

### Finding 컨텍스트 (on-finding 훅)

| 변수 | 타입 | 생명주기 | Setter | Consumer |
|------|------|---------|--------|---------|
| `AGENT_FINDING_ID` | 문자열 (예: `F-012`) | 단일 Finding 기록 이벤트 | harness 전용 — `harness/exec/runner.js`가 on-finding 훅 spawn 시 주입 | `hooks/on-finding.js` |
| `AGENT_SEVERITY` | `CRITICAL` \| `HIGH` \| `MEDIUM` \| `LOW` \| `INFO` | 단일 Finding 기록 이벤트 | harness 전용 — `harness/exec/runner.js` | `hooks/on-finding.js` |
| `AGENT_DIMENSION` | `A1`~`A8` | 단일 Finding 기록 이벤트 | harness 전용 — `harness/exec/runner.js` | `hooks/on-finding.js` (known_findings.yaml 조회) |

> Finding 컨텍스트 변수는 **harness-only**다. VA Auditor/Verifier 에이전트가
> 직접 export하지 않으며, harness 미사용(메인 세션 오케스트레이션) 플로우에서는
> on-finding 훅이 트리거되지 않는다.

---

## 데이터 플로우

설치형 native 정본은 [최상위 중계](../scripts/install/native-broker.md)다:
Lead reserve/prepare → CISO dispatch/native spawn → 독립 전문가 → CISO record-result →
동일 Lead 후속 호출·게이트·사용량 처리·ack-result. Lead의 생성 도구는 필요하지 않다.
`native/` 요청/영수증의 `logical_parent_id`와 `execution_parent_id`를 구분하며,
Claude의 `host_agent_id`를 CH015 해시 신원으로 오인하지 않는다. 환경변수나 권한을 추가하지 않는다.

아래 그림은 legacy/harness 데이터 흐름이며 native 도구 호출 계층을 뜻하지 않는다.

```
┌────────────────────┐
│  OffSec Lead       │  engagement 시작
│  (메인 세션)        │ ─────────────────┐
└────────────────────┘                   │
         │                               │
         │ 1) 매 sub-agent 호출 전          │
         │    export AGENT_ROLE     │
         │    export AGENT_VERIFY_ROUND    │
         │    export AGENT_PHASE           │
         │                               │
         ▼                               │
┌────────────────────┐                   │
│  Agent Tool (VA /  │                   │
│  Verifier / etc)   │                   │
└────────────────────┘                   │
         │                               │
         │ 2) 반환 시 usage 메타데이터      │
         │    (input_tokens/output_tokens) │
         │                               │
         ▼                               │
┌────────────────────────────────┐      │
│  hooks/agent-wrapper.js        │◀─ stdin JSON
│  ─ usage → TOKENS/COST_USD     │
│  ─ findings → 3 counters       │
│  ─ spawnSync post-phase.js     │      │
└────────────────────────────────┘      │
         │                               │
         ▼                               │
┌────────────────────────────────┐      │
│  hooks/post-phase.js           │      │
│  ─ append phase_log.jsonl      │      │
│  ─ budget-tracker.track()      │      │
│  ─ exit 2 if budget exceeded   │──────┘
└────────────────────────────────┘
```

---

## Sub-Agent에 전달하는 방법

아래 두 경로는 legacy/harness 인터페이스 설명이다. 설치형 native 호출에서는 이를 직접
구성하지 않고 `native-agent.cjs` 바인딩과 `gate` adapter를 사용한다.

1. Claude/Codex hook payload의 `env` 또는 top-level 필드에 `AGENT_*` 값을 넣는다.
2. 프롬프트 앞부분에 다음 블록을 포함하고, sub-agent가 Bash 도구로 필요한
   런타임 명령을 실행할 때 이 값을 export 한다.

```
[CH015 Runtime Context]
AGENT_ENGAGEMENT_DIR={engagement_dir}
AGENT_ENGAGEMENT_ID={engagement_id}
AGENT_ROLE=verifier          # 또는 해당 역할
AGENT_VERIFY_ROUND=1st
AGENT_PHASE=verify
```

> ⚠️ **경고 — 경로 2(Bash export)는 훅 강제(enforcement)에 무효하다.**
> 에이전트가 Bash 도구 안에서 `export AGENT_*`를 실행해도 그 값은 해당 Bash
> 프로세스에만 존재하며, PreToolUse 훅(`hooks/pre-tool-use.js`)은 **별도
> 프로세스로 스폰**되므로 전파되지 않는다. 즉 Bash export만으로는 Invariant
> 강제(I1/I2 차단)가 작동하지 않는다. 경로 2는 에이전트가 Bash 명령 내부에서
> 직접 소비하는 런타임 값(예: 스크립트 인자) 용도에만 유효하다.
> 훅 강제에 유효한 경로는 (a) hook payload/agent 메타데이터 주입(경로 1)과
> (b) 아래 "PreToolUse 훅의 값 해석 우선순위" 5번의 **파일 경로 기반 추론**뿐이다.

---

## PreToolUse 훅의 값 해석 우선순위

`hooks/pre-tool-use.js` → `verify-invariants.preToolUseCheck` 는 다음 순서로
환경 값을 읽는다:

1. **stdin JSON의 `env` 필드** (harness가 풍부한 컨텍스트를 제공할 때)
2. **stdin JSON의 top-level 필드** (`AGENT_ROLE`, `AGENT_ENGAGEMENT_DIR`,
   `agent_role`, `engagement_dir`, `verify_round`)
3. **stdin JSON의 agent 메타데이터** (`subagent_type`, `agent.name`,
   `agent.role`, `agent.type`)에서 역할 추론
4. **프로세스 `process.env`** (위 컨텍스트가 없을 때 shell export 값)
5. **파일 경로 기반 fallback**
   - `AGENT_ENGAGEMENT_DIR` 없으면 접근 대상 파일의 디렉토리를 engagement dir로 추론
   - `AGENT_VERIFY_ROUND` 없으면 `02a_verify_autonomous-<round>.md` 파일명에서 추론
   - round 추론 실패 시 기본값 `1st`

이 설계 덕분에 harness 통합 여부와 무관하게 환경변수 방식으로도 동작한다.

---

## Hook 활성화 (설치/재시작 절차)

새 설치기는 `scripts/install/adapters.cjs`에서 CLI별 설정을 생성합니다.
Claude는 settings.json, Codex는 hooks.json에 훅을 등록합니다.
절대경로를 안전하게 인용하며, 설치 영수증에 기록된 정확한 항목만 갱신·제거합니다.
기존 사용자 훅은 보존합니다. 예전 `_ch015` 표식 설치는 자동으로 삭제하지 않습니다.

Codex는 네이티브 서브에이전트를 사용합니다. `native-agent.cjs`는 로컬 요청 생성과
연결 확인만 수행하며 CLI를 다시 실행하지 않습니다. `SubagentStart.agent_id`와
훅/도구의 `CODEX_THREAD_ID` 대조는 strict proof 조건입니다. 훅 환경에 이 값이
없을 수 있으며 observe는 훅 측 정보 부재를 기록합니다. 실제 도구 ID는 여전히 필요합니다.
부모일 수 있는 훅 `session_id`를 자식 ID로 사용하지 않습니다. 상세 절차는
[Codex 네이티브 계약](../scripts/install/codex-native.md)을 따릅니다.

두 CLI 모두 [공통 네이티브 절차](../scripts/install/native-execution.md)를 사용합니다.
`native-runtime.cjs`가 역할·범위·라운드·그룹과 불변 요청/연결을 관리하고,
`native-hosts.cjs`만 CLI별 식별자와 위임 도구 형식을 변환합니다.
Claude는 훅 session_id/agent_id를 사용하며,
로컬 helper의 `--identity HOST:ID`를 실제 호출 훅과 대조합니다.
`run-agent.cjs`는 모든 CLI의 중첩 실행을 거부하는 호환 진입점으로 남습니다.
기존 invariant/report/agent-plan/agent-wrapper 게이트는 공통으로 유지합니다.
다른 검증 그룹·라운드의 완료 파일 쓰기도 차단합니다.

1. `./install.sh --claude` 또는 `--codex`로 설치하고 해당 CLI를 재시작합니다.
2. CLI의 훅 등록·활성화를 확인합니다. Codex는 `/hooks`에서 현재 정의를 검토·신뢰해야 합니다.
3. 실제 독립 세션에서 봉인 읽기 차단과 정상 소스 읽기를 검증합니다.
4. 설치 성공과 실제 실행 검증은 별개입니다. `--doctor`도 모델 호출을 수행하지 않습니다.

`--no-hooks`는 지원하지 않습니다. 훅 신뢰·권한 우회도 설치하지 않습니다.
쉘을 통한 보고서 쓰기 등 기존 훅 적용 범위의 한계는 여전히 존재합니다.
세부 절차는 [설치 가이드](installation.md)와
[CLI 실행 계약](../scripts/install/runtime-contract.md)을 따릅니다.

---

## 테스트 시 수동 세팅 예시

```bash
# 디버깅용 단일 verifier 호출 시뮬레이션
export AGENT_ENGAGEMENT_DIR=/tmp/ch015-debug
export AGENT_ENGAGEMENT_ID=debug-001
export AGENT_ROLE=verifier
export AGENT_VERIFY_ROUND=1st
export AGENT_PHASE=verify

mkdir -p $AGENT_ENGAGEMENT_DIR
# 자율 탐색 결과 파일 생성 전에 VA 보고서를 Read 하려 하면
# PreToolUse 훅이 exit 2로 차단해야 한다.
```

---

## MCP 서버에는 왜 없는가

- MCP 서버는 **engagement 경계를 넘나드는 장기 프로세스**다. Phase마다 바뀌는
  값(`AGENT_ENGAGEMENT_DIR`, `AGENT_VERIFY_ROUND`)을 MCP env에 주입해도 spawn 시점 값에
  고정되어 **올바른 동작 보장 불가**.
- MCP가 읽는 `AGENT_*` 변수는 `AGENT_REPORTS_DIR` 하나다. Native helper에서는
  바인딩한 실행의 `report/` 경로지만, MCP는 자신의 시작 시점 값을 유지한다.
  다른 실행으로 바인딩했다고 이미 시작한 MCP의 업로드 범위가 바뀌지는 않는다.
- 보고서를 업로드할 MCP는 해당 실행의 report 경로를 지정해 시작한다. 미설정 시
  MCP 자체 fallback인 `./reports`는 새 실행의 report 경로를 자동으로 찾지 않는다.
- MCP `.mcp.json` / `mcp-server/config.js`의 업로드 설정과 호출별 역할/round/phase
  환경을 구분한다. 저장 루트와 실행별 경로는 [분석 저장소](analysis-storage.md)를 참조한다.
