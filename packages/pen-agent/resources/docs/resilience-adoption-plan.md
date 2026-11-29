# CH015 Resilience Adoption Plan

> 설계·재검토 기록이며 현재 실행 지침이 아니다. 아래 As-Is·제안 코드·예시 명령은
> 작성 시점을 기준으로 보존한다. 현재의 중계 복구는
> [root broker](../scripts/install/native-broker.md), 역할/완료/발행 규칙은
> [공통 실행 계약](../scripts/install/native-execution.md)을 따른다.
> 이 설계안만으로 `--resume`, transcript 수집, signal cleanup 구현을 가정하지 않는다.

> DCRH(Defending Code Reference Harness)에서 차용하는 3개 기능의 상세 설계.
> 기준 코드: `harness/agent.py`, `harness/cli.py` (DCRH) ↔ `harness/exec/runner.js`, `harness/exec/state-manager.js`, `hooks/` (ch015)

---

## 현재 상태 분석 (As-Is)

| 기능 | ch015 현재 | Gap |
|------|-----------|-----|
| Resume | `state-manager.js` checkpoint (phase 단위 YAML) → `runner.js`가 로드 시 이어받기 | CLI 레벨 `--resume <dir>` 없음. OffSec Lead 세션이 죽으면 checkpoint 존재해도 수동 복구 필요 |
| Transcript | `agent_invocations.jsonl` (호출 메타만 기록) | Per-turn 대화 내용 없음. mid-kill 시 Agent 내부 추론 과정 유실 |
| Signal handling | 없음 — Claude Code 세션 종료에 의존 | SIGTERM/SIGINT 시 sub-agent 정리 없음. orphan agent 가능 |

---

## Feature 1: Batch Resume CLI (`--resume <engagement_dir>`)

### 1.1 설계 목표

중단된 engagement를 **단일 명령어**로 재개. 사용자가 checkpoint 파일을 수동으로 찾거나 phase index를 계산할 필요 없이, engagement_dir만 지정하면 마지막 성공 phase 이후부터 자동 속행.

### 1.2 DCRH 참조 포인트

```python
# DCRH harness/cli.py L72-96
def _load_run_checkpoint(out_dir: Path) -> RunResult | None:
    p = out_dir / "result.json"
    if d.get("status") not in _RUN_TERMINAL:
        return None  # agent_failed/error → 재시도 대상
    return RunResult.from_dict(d)

# CLI 인터페이스
p_run.add_argument("--resume", type=Path, default=None, metavar="DIR")
```

핵심 원리:
- Terminal status (`crash_found`, `crash_rejected`, `no_crash_found`) → skip
- Non-terminal status (`agent_failed`, `error`, `build_failed`) → retry
- `found_bugs.jsonl`, `focus_areas.json` 보존 → 동일 context 보장

### 1.3 ch015 적용 설계

#### 1.3.1 CLI 인터페이스

```bash
# 신규 커맨드
node harness/exec/runner.js --resume <engagement_dir> [--retry-failed] [--from-phase <phase>]

# 또는 OffSec Lead 프롬프트에서
/ch015:run --resume /path/to/engagement_dir
```

#### 1.3.2 Phase Status Taxonomy (상태 분류)

```yaml
# state-manager.js checkpoint의 phase_results[phase].status 기준
TERMINAL_SKIP:        # 재실행 불필요
  - "completed"
  - "skipped" (fallback_to_llm: true)

RETRYABLE:            # 자동 재시도
  - "error"
  - "pending"         # artifact 미수집 (agent가 중간에 죽음)

NEVER_RETRY:          # 사용자 개입 필요
  - "blocked"         # budget 초과, CISO 에스컬레이션 필요

NOT_STARTED:          # 아직 실행 안 됨
  - (phase_results에 키 없음)
```

#### 1.3.3 Resume 로직 (runner.js 확장)

```javascript
// harness/exec/runner.js — run() 메서드 확장
async run() {
  // ... existing checkpoint load ...

  if (this.config.resume) {
    // 1. engagement_dir에서 checkpoint 로드
    const checkpoint = this.state.loadCheckpoint();
    if (!checkpoint) {
      throw new Error(`RESUME_NO_CHECKPOINT: ${this.engagementDir}에 유효한 checkpoint 없음`);
    }

    // 2. checkpoint identity 검증 (기존 로직)
    this.validateCheckpointState(checkpoint);

    // 3. 상태별 분기
    const lastCompleted = checkpoint.phase_index;
    startPhaseIdx = lastCompleted + 1;

    // 4. --retry-failed: error/pending phase를 재시도
    if (this.config.retryFailed) {
      for (let i = 0; i <= lastCompleted; i++) {
        const phase = this.phases[i];
        const result = checkpoint.phase_results[phase];
        if (result?.status === 'error' || result?.status === 'pending') {
          startPhaseIdx = Math.min(startPhaseIdx, i);
          // 해당 phase 결과를 제거하여 재실행 유도
          delete checkpoint.phase_results[phase];
        }
      }
    }

    // 5. --from-phase: 특정 phase부터 강제 재시작
    if (this.config.fromPhase) {
      const idx = this.phases.indexOf(this.config.fromPhase);
      if (idx === -1) throw new Error(`Unknown phase: ${this.config.fromPhase}`);
      startPhaseIdx = idx;
    }

    // 6. 기존 findings/results 복원
    this.results.findings = checkpoint.findings_so_far || [];
    this.results.phaseResults = checkpoint.phase_results || {};

    console.log(`[resume] 재개: phase ${startPhaseIdx}/${this.phases.length} `
      + `(${this.phases[startPhaseIdx]}), 기존 findings ${this.results.findings.length}건`);
  }

  // ... continue with phase loop ...
}
```

#### 1.3.4 Resume Validation Rules

```javascript
// 재개 전 무결성 검증
function validateResumeConditions(engagementDir, checkpoint) {
  const errors = [];

  // R1: target 경로가 여전히 존재하는가
  if (!fs.existsSync(checkpoint.execution_identity.target)) {
    errors.push(`TARGET_MISSING: ${checkpoint.execution_identity.target}`);
  }

  // R2: engagement_dir의 artifact 파일이 checkpoint과 일치하는가
  for (const [phase, result] of Object.entries(checkpoint.phase_results)) {
    if (result.artifact && !fs.existsSync(result.artifact)) {
      errors.push(`ARTIFACT_MISSING: ${phase} → ${result.artifact}`);
    }
  }

  // R3: ch015.config.json이 checkpoint 시점과 동일한가 (digest 비교)
  const currentDigest = buildCheckpointIdentity(/*...*/).digest;
  if (currentDigest !== checkpoint.execution_identity.digest) {
    errors.push(`CONFIG_DRIFT: 설정이 변경됨 — clean re-run 권장`);
  }

  // R4: budget이 아직 남아있는가
  const budget = tryReadJson(path.join(engagementDir, 'budget.json'));
  if (budget && budget.cost_usd >= loadConfig().ch015.limits.cost_limit_usd) {
    errors.push(`BUDGET_EXHAUSTED: $${budget.cost_usd} >= limit`);
  }

  return { ok: errors.length === 0, errors };
}
```

#### 1.3.5 OffSec Lead 통합

```yaml
# offsec-lead.md 추가 규칙
Resume_Protocol:
  trigger: "CISO가 --resume 옵션으로 호출 시"
  steps:
    1. "engagement_dir에서 checkpoint 로드"
    2. "마지막 완료 phase 확인 및 콘솔 출력"
    3. "budget.json 잔여량 확인"
    4. "다음 phase부터 Standard_Flow 속행"
    5. "이전 phase의 findings/artifacts를 프롬프트 컨텍스트에 포함"
  constraints:
    - "checkpoint.execution_identity.digest ≠ current → 경고 후 사용자 확인"
    - "error phase 재시도 시 동일 Agent 호출 1회만 (무한 루프 방지)"
    - "--from-phase는 해당 phase 이전 결과를 보존하되, 해당 phase부터 재실행"
```

#### 1.3.6 CLI 확장 (argparse)

```javascript
// runner.js CLI 인자 추가
case 'resume': config.resume = true; config.engagement_dir = value; i--; break;
case 'retry-failed': config.retryFailed = true; i--; break;
case 'from-phase': config.fromPhase = value; break;
```

---

## Feature 2: Transcript 내구성 (Per-Turn Fsync'd JSONL)

### 2.1 설계 목표

모든 sub-agent(VA, Verifier, Pentester, RedTeam) 세션의 **매 turn 대화 내용**을 JSONL로 실시간 기록. mid-kill에서도 마지막 turn까지의 추론 과정이 디스크에 보존되어 사후 분석 가능.

### 2.2 DCRH 참조 포인트

```python
# DCRH harness/agent.py L180-195
transcript_file = open(transcript_path, "w") if transcript_path else None
# ...
if transcript_file:
    transcript_file.write(
        json.dumps(_truncate_tool_results(msg)) + "\n"
    )
    transcript_file.flush()  # fsync equivalent — OS buffer flush
```

핵심 원리:
- 매 message 수신 시 즉시 write + flush
- `_truncate_tool_results()`: 대형 tool output(ASAN trace 등)을 5000자로 clip → 파일 크기 제어
- kill 후에도 partial transcript 온전 → 디버깅/프롬프트 튜닝에 필수

### 2.3 ch015 적용 설계

#### 2.3.1 Transcript 파일 구조

```
{engagement_dir}/transcripts/
├── va-auditor_auth_1st.jsonl          # VA auth group, 1st round
├── va-auditor_data_1st.jsonl          # VA data group, 1st round
├── verifier_auth_1st.jsonl            # Verifier auth group, 1st round
├── va-auditor_feedback_2nd.jsonl      # VA feedback, round 2
├── verifier_feedback_2nd.jsonl        # Verifier feedback, round 2
├── pentester_main.jsonl               # Pentester
└── pentester_redteam.jsonl            # Red Team mode
```

네이밍 규칙: `{agent_role}_{group_or_mode}_{ordinal}.jsonl`

#### 2.3.2 JSONL Entry Schema

```jsonc
{
  "ts": "2026-08-19T10:23:45.123Z",   // ISO timestamp
  "turn": 47,                           // 0-based turn counter
  "role": "assistant",                  // "user" | "assistant" | "system"
  "type": "tool_use",                   // "text" | "tool_use" | "tool_result" | "thinking"
  "tool": "Read",                       // tool name (tool_use/tool_result only)
  "tool_input_summary": "src/auth/middleware.ts:1-50",  // 축약된 tool input
  "content_preview": "...",             // 첫 500자 (full content는 별도 저장 불필요)
  "content_length": 12450,             // 원본 길이
  "tokens": { "input": 1200, "output": 350 },  // turn별 토큰 (가용 시)
  "finding_tags": ["F-001"],           // 이 turn에서 언급된 finding ID (optional)
  "elapsed_ms": 2340                   // 이 turn의 응답 시간
}
```

#### 2.3.3 구현: TranscriptWriter 클래스

```javascript
// 신규 파일: harness/exec/transcript-writer.js
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class TranscriptWriter {
  /**
   * @param {Object} opts
   * @param {string} opts.engagementDir - engagement 디렉토리
   * @param {string} opts.agentRole - 'va-auditor' | 'verifier' | 'pentester'
   * @param {string} opts.sessionId - 그룹/모드/라운드 식별자 (예: 'auth_1st')
   * @param {number} [opts.maxContentPreview=500] - content_preview 최대 길이
   * @param {number} [opts.maxToolInput=200] - tool_input_summary 최대 길이
   */
  constructor(opts) {
    this.dir = path.join(opts.engagementDir, 'transcripts');
    this.role = opts.agentRole;
    this.sessionId = opts.sessionId;
    this.maxPreview = opts.maxContentPreview || 500;
    this.maxToolInput = opts.maxToolInput || 200;
    this.turnCounter = 0;
    this.fd = null;
    this.filePath = null;
  }

  open() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.filePath = path.join(this.dir, `${this.role}_${this.sessionId}.jsonl`);

    // Symlink guard
    if (fs.existsSync(this.filePath) && fs.lstatSync(this.filePath).isSymbolicLink()) {
      throw new Error(`TRANSCRIPT_PATH_UNSAFE: symlink ${this.filePath}`);
    }

    // Append mode — resume 시 기존 transcript에 이어쓰기
    this.fd = fs.openSync(this.filePath, 'a', 0o600);
    return this;
  }

  /**
   * 단일 turn 기록. 호출 즉시 flush.
   * @param {Object} entry - raw turn data
   */
  write(entry) {
    if (!this.fd) throw new Error('TranscriptWriter not opened');

    const record = {
      ts: new Date().toISOString(),
      turn: this.turnCounter++,
      role: entry.role || 'unknown',
      type: entry.type || 'text',
      tool: entry.tool || undefined,
      tool_input_summary: this._truncate(entry.toolInput, this.maxToolInput),
      content_preview: this._truncate(entry.content, this.maxPreview),
      content_length: (entry.content || '').length,
      tokens: entry.tokens || undefined,
      finding_tags: entry.findingTags || undefined,
      elapsed_ms: entry.elapsedMs || undefined,
    };

    // Remove undefined keys for compact JSONL
    const clean = JSON.parse(JSON.stringify(record));
    const line = JSON.stringify(clean) + '\n';

    fs.writeSync(this.fd, line);
    fs.fsyncSync(this.fd);  // ← 핵심: mid-kill에서도 이 turn까지 보존
  }

  /**
   * Heartbeat — 장시간 침묵 시 alive 증명
   */
  writeHeartbeat(toolCallCount, msgCount) {
    this.write({
      role: 'system',
      type: 'heartbeat',
      content: `[heartbeat] ${toolCallCount} tool calls (${msgCount} msgs)`,
    });
  }

  close() {
    if (this.fd !== null) {
      fs.closeSync(this.fd);
      this.fd = null;
    }
  }

  /** @private */
  _truncate(str, max) {
    if (!str) return undefined;
    return str.length <= max ? str : str.slice(0, max) + '…[truncated]';
  }
}

module.exports = TranscriptWriter;
```

#### 2.3.4 Agent Wrapper 통합

```javascript
// hooks/agent-wrapper.js 확장 — Agent 호출 전후에 transcript 연동
//
// 현재 agent-wrapper.js는 stdin JSON으로 usage/findings 메타를 받음.
// 확장: Agent 세션의 streaming output을 intercept하여 TranscriptWriter에 전달.
//
// 구현 경로:
//   OffSec Lead가 Agent() 호출 시 → Claude Code가 sub-agent 세션 생성 →
//   sub-agent의 각 turn은 parent 세션에 streaming으로 반환됨 →
//   PostToolUse(Agent) hook에서 반환된 content를 transcript에 기록

// hooks/post-agent-transcript.js (신규)
'use strict';

const TranscriptWriter = require('../harness/exec/transcript-writer');

function recordAgentTranscript(hookInput) {
  const { engagement_dir, agent_role, session_id, messages } = hookInput;
  if (!engagement_dir || !messages) return;

  const writer = new TranscriptWriter({
    engagementDir: engagement_dir,
    agentRole: agent_role || 'unknown',
    sessionId: session_id || 'main',
  }).open();

  try {
    for (const msg of messages) {
      writer.write({
        role: msg.role,
        type: msg.type || 'text',
        tool: msg.tool_name,
        toolInput: msg.tool_input ? JSON.stringify(msg.tool_input).slice(0, 500) : undefined,
        content: msg.content || msg.text || '',
        tokens: msg.usage,
        elapsedMs: msg.elapsed_ms,
      });
    }
  } finally {
    writer.close();
  }
}
```

#### 2.3.5 Transcript 활용 경로

| 소비자 | 용도 |
|--------|------|
| Resume | 재개 시 마지막 turn 확인 → agent가 어디까지 진행했는지 판단 |
| Budget tracker | turn별 token 합산으로 정밀 비용 추적 |
| Debugging | Agent가 왜 특정 Finding을 놓쳤는지 사후 분석 |
| FAT eval | 행동 평가 시 중간 추론 과정 검증 |
| Compliance audit | 규제 산업에서 "AI가 무엇을 봤는지" 증적 요구 대응 |

#### 2.3.6 크기 제어

```yaml
Transcript_Size_Control:
  max_content_preview: 500        # 각 turn의 content를 500자로 축약
  max_tool_input_summary: 200     # tool input 경로/패턴만 기록
  heartbeat_interval: 25          # DCRH와 동일: 25 turn마다 heartbeat
  rotation:                        # 파일 크기 초과 시 rotation
    max_file_size_mb: 50
    strategy: "새 파일 생성 (_{N} 접미)"
  retention:
    keep_days: 30                  # engagement 완료 후 30일 보존
    compress_after_days: 7         # 7일 후 gzip 압축
```

---

## Feature 3: Signal Handler (SIGTERM/SIGINT Orphan Cleanup)

### 3.1 설계 목표

OffSec Lead 세션이 signal(Ctrl+C, 터미널 닫기, OOM kill 등)로 죽을 때:
1. 실행 중인 sub-agent를 graceful하게 종료
2. checkpoint를 emergency save
3. transcript를 flush/close
4. budget 상태를 기록
5. orphan 프로세스가 남지 않도록 보장

### 3.2 DCRH 참조 포인트

```python
# DCRH harness/cli.py L121-145
def _on_signal(signum, frame):
    print(f"\n[cleanup] signal {signum} received, ...")
    terminate_subprocesses()  # /proc 순회 → PPID==me → SIGKILL
    # container cleanup
    r = subprocess.run(["docker", "ps", "-q", "--filter", f"name=find_{t}_", ...])
    ids = r.stdout.split()
    if ids:
        subprocess.run(["docker", "rm", "-f", *ids])
    # re-raise for proper exit code
    signal.signal(signum, signal.SIG_DFL)
    signal.raise_signal(signum)
```

핵심 원리:
- Signal handler 등록 → cleanup 실행 → signal re-raise (exit code 반영)
- orphan Node 프로세스 탐지: `/proc` 순회로 PPID 기반 kill
- 컨테이너 정리: docker rm -f로 잔존 컨테이너 제거
- transcript는 per-write flush이므로 signal 시점에 이미 디스크에 있음

### 3.3 ch015 적용 설계

#### 3.3.1 ch015 컨텍스트 차이점

| DCRH | ch015 |
|------|-------|
| Docker 컨테이너 내 agent | Claude Code sub-agent (프로세스 기반) |
| `docker rm -f` 로 cleanup | Claude Code 세션은 external process가 아님 — parent 세션 종료 시 자동 종료 |
| /proc 순회로 orphan 탐지 | macOS에선 /proc 없음 → `pgrep`/`pkill` 사용 |
| Signal handler가 Python 코드 | Node.js `process.on('SIGTERM', ...)` |

ch015의 sub-agent는 Claude Code의 Agent() 도구를 통해 spawned되므로, Docker 컨테이너 cleanup은 불필요. 대신:
- **Runner 프로세스** (node runner.js)가 signal을 받으면 checkpoint emergency save
- **OffSec Lead 세션** (claude 프로세스)이 죽으면 sub-agent도 자동 종료 (Claude Code 동작)
- **잔존 위험**: hooks의 background Bash 프로세스, AST context-builder.js 등

#### 3.3.2 구현: Signal Handler 모듈

```javascript
// 신규 파일: harness/exec/signal-handler.js
'use strict';

const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

let _cleanup = null;
let _installed = false;

/**
 * Register signal handlers for graceful shutdown.
 * @param {Object} opts
 * @param {Function} opts.onCleanup - async cleanup callback
 * @param {string} opts.engagementDir - for emergency checkpoint
 * @param {Object} [opts.transcriptWriters] - Map<string, TranscriptWriter>
 * @param {Object} [opts.stateManager] - StateManager instance
 */
function install(opts) {
  if (_installed) return;
  _installed = true;
  _cleanup = opts;

  const handler = (signal) => {
    process.stderr.write(`\n[ch015:cleanup] signal ${signal} received\n`);

    // 1. Transcript flush & close
    if (_cleanup.transcriptWriters) {
      for (const [id, writer] of Object.entries(_cleanup.transcriptWriters)) {
        try {
          writer.write({
            role: 'system',
            type: 'signal',
            content: `[SIGNAL] ${signal} — session terminated`,
          });
          writer.close();
        } catch (e) {
          process.stderr.write(`  transcript close error (${id}): ${e.message}\n`);
        }
      }
    }

    // 2. Emergency checkpoint save
    if (_cleanup.stateManager && _cleanup.emergencyState) {
      try {
        _cleanup.stateManager.saveCheckpoint({
          ..._cleanup.emergencyState(),
          timestamp: new Date().toISOString(),
          interrupted_by: signal,
        });
        process.stderr.write('  emergency checkpoint saved\n');
      } catch (e) {
        process.stderr.write(`  checkpoint save error: ${e.message}\n`);
      }
    }

    // 3. Kill orphan child processes (macOS compatible)
    terminateChildren();

    // 4. Budget state flush
    if (_cleanup.engagementDir) {
      try {
        const budgetPath = path.join(_cleanup.engagementDir, 'budget.json');
        if (fs.existsSync(budgetPath)) {
          // budget.json은 이미 atomic write 패턴이므로 추가 flush 불필요
          // interrupted 마커만 추가
          const budget = JSON.parse(fs.readFileSync(budgetPath, 'utf8'));
          budget.interrupted_at = new Date().toISOString();
          budget.interrupted_by = signal;
          const tmp = `${budgetPath}.tmp.${process.pid}`;
          fs.writeFileSync(tmp, JSON.stringify(budget, null, 2), 'utf8');
          fs.renameSync(tmp, budgetPath);
        }
      } catch (e) {
        process.stderr.write(`  budget flush error: ${e.message}\n`);
      }
    }

    // 5. Audit log entry
    if (_cleanup.engagementDir) {
      try {
        const auditPath = path.join(_cleanup.engagementDir, 'audit.log');
        const entry = `${new Date().toISOString()} SIGNAL_INTERRUPTED signal=${signal} pid=${process.pid}\n`;
        fs.appendFileSync(auditPath, entry);
      } catch { /* best effort */ }
    }

    // 6. Re-raise signal for proper exit code
    process.stderr.write('  cleanup complete — exiting\n');
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  };

  process.on('SIGTERM', () => handler('SIGTERM'));
  process.on('SIGINT', () => handler('SIGINT'));
  process.on('SIGHUP', () => handler('SIGHUP'));

  // Uncaught exception도 동일 cleanup 경로
  process.on('uncaughtException', (err) => {
    process.stderr.write(`\n[ch015:cleanup] uncaught exception: ${err.message}\n`);
    handler('uncaughtException');
  });
}

/**
 * Kill child processes spawned by this Node process.
 * macOS compatible (no /proc).
 */
function terminateChildren() {
  const myPid = process.pid;

  try {
    if (process.platform === 'darwin') {
      // macOS: pgrep -P <parent_pid>
      const result = execSync(`pgrep -P ${myPid}`, {
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();

      if (result) {
        const childPids = result.split('\n').filter(Boolean);
        for (const pid of childPids) {
          try {
            process.kill(Number(pid), 'SIGKILL');
            process.stderr.write(`  killed child pid ${pid}\n`);
          } catch (e) {
            if (e.code !== 'ESRCH') { // ESRCH = already dead
              process.stderr.write(`  kill ${pid} error: ${e.message}\n`);
            }
          }
        }
      }
    } else {
      // Linux: /proc 순회 (DCRH 패턴)
      const procDir = '/proc';
      if (!fs.existsSync(procDir)) return;

      for (const entry of fs.readdirSync(procDir)) {
        if (!/^\d+$/.test(entry)) continue;
        try {
          const stat = fs.readFileSync(`/proc/${entry}/stat`, 'utf8');
          const afterComm = stat.split(')').slice(1).join(')').trim().split(/\s+/);
          const ppid = Number(afterComm[1]); // state=[0], ppid=[1]
          if (ppid === myPid) {
            process.kill(Number(entry), 'SIGKILL');
            process.stderr.write(`  killed child pid ${entry}\n`);
          }
        } catch { /* skip unreadable */ }
      }
    }
  } catch (e) {
    // pgrep exits non-zero when no match — not an error
    if (!e.message?.includes('Command failed')) {
      process.stderr.write(`  child termination error: ${e.message}\n`);
    }
  }
}

function uninstall() {
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGINT');
  process.removeAllListeners('SIGHUP');
  _installed = false;
  _cleanup = null;
}

module.exports = { install, uninstall, terminateChildren };
```

#### 3.3.3 Runner 통합

```javascript
// harness/exec/runner.js — constructor 또는 run() 시작부에 추가
const signalHandler = require('./signal-handler');
const TranscriptWriter = require('./transcript-writer');

class PipelineRunner {
  async run() {
    // Signal handler 설치
    this.transcriptWriters = {};
    signalHandler.install({
      engagementDir: this.engagementDir,
      transcriptWriters: this.transcriptWriters,
      stateManager: this.state,
      emergencyState: () => ({
        phase: this.currentPhase || 'unknown',
        phase_index: this.currentPhaseIndex || 0,
        total_phases: this.phases.length,
        findings_so_far: this.results.findings,
        phase_results: this.results.phaseResults,
      }),
    });

    // ... existing run logic ...
  }
}
```

#### 3.3.4 on-stop.js Hook 연동

```javascript
// hooks/on-stop.js 확장 — signal 종료 여부 감지
function buildSessionDebrief(engagementDir) {
  // ... existing logic ...

  // Signal 중단 감지
  const budget = tryReadJson(path.join(engagementDir, 'budget.json'));
  if (budget?.interrupted_at) {
    lines.push(`  ⚠️ 비정상 종료: ${budget.interrupted_by} at ${budget.interrupted_at}`);
    lines.push(`  → /ch015:run --resume ${engagementDir} 로 재개 가능`);
  }

  // Transcript 존재 여부
  const transcriptDir = path.join(engagementDir, 'transcripts');
  if (fs.existsSync(transcriptDir)) {
    const files = fs.readdirSync(transcriptDir).filter(f => f.endsWith('.jsonl'));
    const totalLines = files.reduce((sum, f) => {
      const content = fs.readFileSync(path.join(transcriptDir, f), 'utf8');
      return sum + content.split('\n').filter(Boolean).length;
    }, 0);
    lines.push(`  Transcript: ${files.length}개 파일, ${totalLines} turns 기록`);
  }

  return lines;
}
```

#### 3.3.5 OffSec Lead 세션 종료 시나리오

```yaml
Signal_Scenarios:
  Ctrl_C_in_terminal:
    action: "SIGINT → handler → emergency checkpoint + transcript close"
    recovery: "/ch015:run --resume <dir>"

  Terminal_closed:
    action: "SIGHUP → handler → emergency checkpoint"
    note: "Claude Code 세션은 자동 종료됨"

  OOM_kill:
    action: "SIGKILL — handler 미실행"
    mitigation: "per-write flush 덕분에 transcript는 마지막 write까지 보존"
    recovery: "checkpoint는 마지막 saveCheckpoint() 시점까지만 유효"

  Budget_exceeded:
    action: "budget-tracker.js exit 2 → Lead가 Convergence로 점프"
    note: "이것은 signal이 아닌 정상 종료 경로"

  Agent_timeout:
    action: "Claude Code의 Agent() 타임아웃 → error 반환 → Lead가 recovery 규칙 적용"
    note: "Signal handler 불필요 — 정상 에러 처리 경로"
```

---

## 통합 구현 로드맵

### Phase 1: Transcript (우선순위 최고 — 다른 기능의 기반)

| Step | Task | 파일 | 난이도 |
|------|------|------|--------|
| 1.1 | `TranscriptWriter` 클래스 구현 | `harness/exec/transcript-writer.js` | Low |
| 1.2 | Unit test | `harness/exec/transcript-writer.test.js` | Low |
| 1.3 | `agent-wrapper.js`에 transcript 연동 | `hooks/agent-wrapper.js` | Medium |
| 1.4 | OffSec Lead의 Agent 호출 후 transcript 경로 전달 규칙 | `agents/offsec/offsec-lead.md` | Low |

### Phase 2: Signal Handler (Transcript 의존)

| Step | Task | 파일 | 난이도 |
|------|------|------|--------|
| 2.1 | `signal-handler.js` 구현 | `harness/exec/signal-handler.js` | Medium |
| 2.2 | macOS `pgrep` 기반 child kill 테스트 | `harness/exec/signal-handler.test.js` | Medium |
| 2.3 | `runner.js`에 signal handler 설치 | `harness/exec/runner.js` | Low |
| 2.4 | `on-stop.js`에 interrupted 감지 | `hooks/on-stop.js` | Low |

### Phase 3: Resume CLI (Checkpoint + Signal 의존)

| Step | Task | 파일 | 난이도 |
|------|------|------|--------|
| 3.1 | `--resume` CLI 인자 파싱 | `harness/exec/runner.js` | Low |
| 3.2 | Resume validation rules | `harness/exec/state-manager.js` | Medium |
| 3.3 | Error/pending phase 재시도 로직 | `harness/exec/runner.js` | Medium |
| 3.4 | `--from-phase` 강제 재시작 | `harness/exec/runner.js` | Low |
| 3.5 | OffSec Lead Resume_Protocol | `agents/offsec/offsec-lead.md` | Low |
| 3.6 | Integration test (kill → resume → complete) | `harness/exec/runner.test.js` | High |

### 예상 소요

| Phase | 구현 | 테스트 | 문서 | 합계 |
|-------|------|--------|------|------|
| 1 (Transcript) | 2h | 1h | 0.5h | 3.5h |
| 2 (Signal) | 3h | 2h | 0.5h | 5.5h |
| 3 (Resume) | 4h | 3h | 1h | 8h |
| **Total** | **9h** | **6h** | **2h** | **17h** |

---

## 리스크 & 제약 사항

### R1: Claude Code Agent() 도구의 한계

Claude Code의 `Agent()` 도구는 sub-agent 세션의 per-turn streaming을 parent에 노출하지 않을 수 있음. 이 경우 transcript 기록은 **agent 반환 시점에 일괄 기록**으로 fallback해야 함 (DCRH의 실시간 fsync 수준은 아니지만 mid-kill 시 partial 보존은 가능).

**Mitigation:** agent-wrapper.js가 PostToolUse(Agent) 시점에 sub-agent의 `result.messages` (또는 이에 준하는 반환)를 transcript로 기록. 실시간은 아니지만, agent 단위로는 보존됨.

### R2: macOS Signal 제약

macOS에서 SIGKILL은 handler가 실행되지 않음. OOM kill = SIGKILL이므로 emergency checkpoint 미보존 가능.

**Mitigation:** Transcript의 per-write fsync가 1차 방어선. Checkpoint는 매 phase 완료 시 저장되므로, 최대 1개 phase 분량만 유실.

### R3: Checkpoint Identity Drift

Target 코드가 resume 사이에 변경되면 (`git pull`) 이전 findings가 무효화될 수 있음.

**Mitigation:** `buildCheckpointIdentity()`의 digest에 target path를 포함하지만 target content hash는 포함하지 않음 (비용 과다). 대신 `--resume` 시 warning을 출력하고 사용자 확인을 요구하는 옵션 제공 (`--resume-force`로 강제 진행).

### R4: Transcript 디스크 사용량

대규모 engagement(VA grouped 4 + Verifier 4 + feedback 2라운드 + Pentest + RedTeam)에서 transcript 총량 예상: ~50-100MB (500자 preview 기준).

**Mitigation:** 위 크기 제어 정책 적용 (max_file_size_mb: 50, 7일 후 gzip).

---

## 검증 기준 (Acceptance Criteria)

### AC-1: Resume

```bash
# 시나리오: VA 완료 후 강제 kill → resume → Verify부터 재개
node runner.js --target /app --mode va --engagement-dir /tmp/test-eng &
PID=$!
sleep 60 && kill -TERM $PID  # VA 완료 후 Verify 진입 전에 kill

# 재개
node runner.js --resume /tmp/test-eng
# 예상: "Resuming from checkpoint: phase 'architecture' (3/8)"
# 예상: Verify부터 실행, 이전 findings 보존
```

### AC-2: Transcript

```bash
# 시나리오: Agent 실행 중 kill → transcript 파일에 마지막 turn까지 기록됨
kill -9 $PID  # 강제 종료
wc -l /tmp/test-eng/transcripts/va-auditor_auth_1st.jsonl
# 예상: 0이 아닌 줄 수 (마지막 fsync된 turn까지)
tail -1 /tmp/test-eng/transcripts/va-auditor_auth_1st.jsonl | jq .turn
# 예상: 유효한 JSON + turn number
```

### AC-3: Signal Handler

```bash
# 시나리오: SIGTERM → emergency checkpoint + budget interrupted 마커
kill -TERM $PID
cat /tmp/test-eng/budget.json | jq .interrupted_at
# 예상: ISO timestamp
cat /tmp/test-eng/checkpoints/latest.yaml | grep interrupted_by
# 예상: "SIGTERM"
pgrep -P $PID
# 예상: 빈 출력 (child process 없음)
```

---

## 부록: DCRH ↔ ch015 개념 매핑

| DCRH 개념 | ch015 대응 |
|-----------|-----------|
| `results/<target>/<timestamp>/` | `knowledge-base/engagements/{project}_{YYYYMMDD}/` |
| `result.json` per run | `pipeline_output.yaml` + `checkpoints/latest.yaml` |
| `found_bugs.jsonl` | `agent_invocations.jsonl` + `budget.json` |
| `find_transcript.jsonl` | `transcripts/va-auditor_*.jsonl` |
| `--resume <dir>` | `--resume <engagement_dir>` |
| `_RUN_TERMINAL` status set | `TERMINAL_SKIP` / `RETRYABLE` taxonomy |
| `_on_signal()` + `terminate_subprocesses()` | `signal-handler.js` + `terminateChildren()` |
| Container cleanup (`docker rm -f`) | N/A (Claude Code 세션 자동 종료) |
| `focus_areas.json` checkpoint | `fanout_decision.json` (이미 존재) |
| `--dangerously-no-sandbox` | N/A (ch015는 호스트 직접 실행) |



---

## Adversarial Review (2026-08-19)

> 이 섹션은 설계 완성 후 자체 적대적 검토를 수행한 결과입니다.
> GPT-5.6-sol dispatch를 시도했으나 codex agent 연동 실패(18분+ 무응답)로,
> DCRH 원본 코드와 ch015 기존 인프라를 교차 참조한 자체 비평으로 대체합니다.

---

### AR-1. 기술적 타당성 재평가

#### Feature 1 (Resume CLI): ⚠️ 진입점 혼동

**문제:** 설계가 `runner.js`의 `--resume`을 주 경로로 제시하지만, 실제 `/ch015:run`의 주 실행 경로는 runner.js가 아니라 **OffSec Lead의 Agent() 호출 체인**이다.

- `runner.js`는 harness eval/benchmark 목적의 artifact-driven execution gate
- 실제 `/ch015:run`은 CISO → OffSec Lead → Agent(VA) → Agent(Verifier) → ... 순서로, runner.js를 거치지 않고 Claude Code 세션 내에서 직접 오케스트레이션됨
- runner.js resume가 작동해도 **OffSec Lead 세션이 죽으면 runner.js도 같이 죽음**

**수정 방향:** Resume의 실제 진입점은:
1. `session-start.js` hook에서 이전 engagement의 중단 상태를 감지
2. 사용자에게 `/ch015:run --resume <engagement_dir>` 안내
3. OffSec Lead가 `Resume_Protocol`에 따라 checkpoint를 읽고 해당 phase부터 속행

runner.js `--resume`은 **harness 벤치마크 재실행 전용**으로 scope을 명확히 한다.

#### Feature 2 (Transcript): ❌ per-turn fsync 구조적 불가 → scope 축소

**문제:** Claude Code의 `Agent()` 도구는 sub-agent의 per-turn streaming을 parent에 노출하지 않음. Agent() 반환 시 결과 텍스트만 수신 가능.

설계 문서의 `post-agent-transcript.js`가 `messages` 배열을 기대하지만, **실제 Agent() 반환에는 개별 메시지 배열이 포함되지 않음**.

**현실적 scope:**
- ~~per-turn fsync JSONL~~ → **per-agent-call 단위 기록**
- Agent() 반환 content 전문을 `agent_invocations.jsonl` 확장으로 기록
- TranscriptWriter는 **runner.js 내부의 compute phase**(scoring, evidence-verify 등)에만 적용 가능
- DCRH의 진정한 per-turn fsync는 ch015에서는 Agent() 추상화 한계로 차용 불가

**보존 가치:** mid-kill 시에도 마지막 완료된 Agent() 호출까지의 결과는 `agent_invocations.jsonl`에 이미 기록됨 (기존 인프라). 추가 가치는 Agent() content 전문 보존.

#### Feature 3 (Signal Handler): ✅ 건전, 단 scope 축소

Signal handler 자체는 기술적으로 건전하나, **실질적으로 kill할 child process가 거의 없음:**
- sub-agent는 Claude Code가 관리 (parent session 종료 시 자동 종료)
- runner.js의 child는 hook script(`execFileSync`) 정도 — 이미 synchronous라 orphan 안 됨
- 유일한 실질 대상: AST context-builder.js (async spawn 시)

**핵심 가치는 child kill이 아니라:**
1. Emergency checkpoint save
2. Budget interrupted 마커
3. Audit log 기록

---

### AR-2. 누락된 엣지 케이스

| # | 엣지 케이스 | 영향 | 대응 |
|---|------------|------|------|
| E1 | **Grouped VA(4 parallel) 중 1개만 실패** 시 resume | checkpoint가 phase 단위라 부분 재시도 불가 | Sub-phase checkpoint 필요: `checkpoints/phase_va_auth.yaml` 등 |
| E2 | **Feedback loop 중간에 kill** (round 2 VA 완료, round 2 Verify 미시작) | resume 시 어디서부터? | Feedback iteration을 별도 sub-phase로 취급 + iteration counter를 checkpoint에 포함 |
| E3 | **Disk full 시 fsync 실패** | ENOSPC → throw → uncaughtException → signal handler도 write 시도 → 무한 루프 | Signal handler 내부에 try-catch + "already in cleanup" guard 추가 |
| E4 | **engagement_dir이 NFS/remote mount** | fsync 의미론 상이, rename atomicity 미보장 | 문서에 "local filesystem only" 제약 명시 |
| E5 | **Resume 후 target 코드 변경됨** | 이전 findings가 변경된 코드에 적용 → 무효 file:line | git hash 또는 source-manifest digest를 checkpoint에 포함 + 불일치 시 warning |

---

### AR-3. Python asyncio → Node.js 포팅 의미론적 차이

| 차원 | DCRH (Python) | ch015 (Node.js) | 실질적 차이 |
|------|--------------|----------------|------------|
| 동시성 | `asyncio.gather()` → N coroutines I/O 병렬 | Agent() 병렬은 Claude Code 런타임이 관리 | ch015에서 runner.js의 역할은 "대기 + 파일 확인"뿐 |
| Session resume | `--resume <session_id>` → CLI가 full conversation 복원 | 불가 — Agent()는 매 호출이 fresh session | **turn-level resume는 구조적으로 차용 불가**. phase 단위 재시작만 가능 |
| Signal scope | 오케스트레이터(Python)가 모든 child container lifecycle 소유 | Node runner가 child를 직접 갖지 않음 | `terminateChildren()`이 사실상 kill할 대상 없을 수 있음 |
| Transcript granularity | `docker exec` → stdout per-line intercept → 즉시 flush | Agent() → 반환 시 일괄 수신 | per-turn 불가, per-call만 가능 |

---

### AR-4. 기존 모듈 통합 충돌점

| 모듈 | 충돌점 | 해소 방안 |
|------|--------|----------|
| `state-manager.js` | Checkpoint 스키마에 `interrupted_by` 필드 없음 | v2.1 스키마 확장 + migration fallback (v2.0 읽기 호환) |
| `agent-plan-gate.js` | Resume 시 이미 commit된 reservation re-commit → 중복 오류 | `reconcile`에 `--allow-stale` 옵션 추가하거나, resume 시 stale reservation auto-cleanup |
| `budget-tracker.js` | `interrupted_at` 필드를 모르는 현재 버전이 다음 run에서 읽으면? | budget.json 읽기 시 unknown field 무시 (이미 그럴 것이나 확인 필요) |
| `on-stop.js` | Signal handler와 on-stop hook 이중 실행 가능 | Signal handler에서 `CH015_SIGNAL_CLEANUP_DONE=1` env 설정 → on-stop에서 확인 후 skip |

---

### AR-5. 추가 리스크 (R5-R8)

| # | 리스크 | 심각도 | Mitigation |
|---|--------|--------|-----------|
| R5 | **Transcript가 법적 증거가 됨** — 규제 산업에서 500자 truncation이 증거 불완전성으로 문제 | Medium | `--full-transcript` 옵션으로 무제한 기록 모드 제공 |
| R6 | **Resume 후 target 코드 변경 미감지** — 수정된 코드에 이전 findings 적용 오류 | High | checkpoint에 `source_manifest.json` digest 포함 + 불일치 시 `CONFIG_DRIFT` 경고 |
| R7 | **Signal handler의 synchronous 처리가 event loop block** — `fs.fsyncSync()` + `execSync(pgrep)` | Low | 총 시간 5초 이내 (pgrep timeout: 5s) — 비정상 종료 경로이므로 허용 |
| R8 | **Transcript에 PII 포함** — 코드 내 개인정보가 30일 보존 | Medium | retention 정책에 data classification 연동 (regulated level은 7일로 단축) |

---

### AR-6. 구현 시간 재추정

| Phase | 원안 | 수정 추정 | 차이 원인 |
|-------|------|----------|----------|
| 1 (Transcript) | 3.5h | **5-6h** | Agent() 반환 구조 조사 + per-agent-call 방식 재설계 필요 |
| 2 (Signal) | 5.5h | **3-4h** | kill 대상이 거의 없어 scope 축소. Emergency checkpoint + audit log가 핵심 |
| 3 (Resume) | 8h | **12-15h** | Grouped 부분 실패, feedback loop 중간 kill, agent-plan-gate stale reservation 처리 과소평가 |
| **Total** | **17h** | **20-25h** | Phase 3의 엣지 케이스 처리가 주 원인 |

---

### AR-7. 종합 판정

| 항목 | 평가 | 조치 |
|------|------|------|
| 설계 방향성 | ✅ 올바름 | 유지 |
| Feature 1 (Resume) | ⚠️ 진입점 혼동 + grouped 부분 실패 미고려 | runner.js scope 명확화 + sub-phase checkpoint 추가 설계 |
| Feature 2 (Transcript) | ❌ per-turn fsync 구조적 불가 | **per-agent-call transcript**으로 scope 축소. TranscriptWriter는 compute phase 전용 |
| Feature 3 (Signal) | ✅ 건전, scope만 축소 | terminateChildren() 최소화, emergency checkpoint이 핵심 가치로 재포지셔닝 |
| 시간 예상 | ⚠️ 과소 (17h → 20-25h) | 22h로 상향 조정 |
| 문서 품질 | ✅ 코드 예시, 참조, 리스크 분석 포함 | 이 AR 섹션으로 보완 완료 |

### AR-8. 필수 수정 사항 (Must-Fix before implementation)

1. **Feature 2 scope 변경**: `TranscriptWriter`의 `write()` 호출 지점을 `Agent() 반환 후` + `compute phase 내부`로 한정. per-turn 시나리오 삭제.
2. **Sub-phase checkpoint 설계 추가**: grouped VA/Verify의 개별 group 성공/실패를 독립 추적하는 `checkpoints/sub/phase_va_{group}.yaml` 구조.
3. **R6 대응 구현**: `buildCheckpointIdentity()`에 `source_manifest_digest` 필드 추가. resume 시 현재 manifest와 비교.
4. **Signal/on-stop 이중 실행 방지**: env guard 패턴 구현.
