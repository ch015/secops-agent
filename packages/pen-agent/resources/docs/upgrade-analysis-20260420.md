# CH015 Opus 4.7 Upgrade Analysis Report

**Date:** 2026-04-20  
**Scope:** 2026-04-17 commit `1cb4fd4` (159 files, +14,842 / -12,143 lines)  
**Analyst:** Claude Opus 4.6 independent review  

---

## Executive Summary

| Verdict | Description |
|---------|-------------|
| **Overall** | 개선 60% / 과도 25% / 부족 15% |
| **Architecture** | 조건부 로딩, Autonomous First 검증, 파일 기반 핸드오프 등 **설계 수준은 확실히 향상** |
| **Token Efficiency** | offsec-lead.md 단일 파일이 ~15K 토큰으로 **컨텍스트의 약 7.5% 독점** — 심각한 bloat |
| **Code Quality** | MCP 서버, hooks, 평가 harness는 **프로덕션 수준**. runner.js는 **반쪽 파이프라인** |
| **Test Suite** | 112개 테스트 전체 통과. **실질적 보안 테스트**이며 boilerplate 아님 |

### One-Line Verdict
> 핵심 아키텍처와 보안 하드닝은 진짜 개선이지만, Opus 4.7의 긴 컨텍스트에 취해 일부 파일이 비대해졌고, 실행 불가능한 거버넌스 절차가 혼입되었다.

---

## 1. Genuinely Improved (개선된 부분)

### 1.1 Verifier Autonomous First (R0.5) Architecture
- **What:** Verifier가 VA 보고서를 읽기 전에 독립적 분석을 먼저 수행
- **Why it matters:** Anchoring bias 방지 — VA가 놓친 것을 찾고, VA가 과대평가한 것을 잡음
- **Evidence:** `hooks/verify-invariants.js` + `hooks/pre-tool-use.js`가 실제로 이 invariant를 Claude Code hook으로 강제. 18개 테스트 통과
- **Grade: A**

### 1.2 MCP Server Security Hardening
- **What:** Slack/Jira/Confluence 통합 서버에 SSRF 방어, 엔티티 디코딩 바이패스 차단, JQL allowlist, 파일 업로드 샌드박스 구현
- **Why it matters:** MCP 서버가 공격 표면이 되는 것을 실질적으로 방지
- **Evidence:** 57개 테스트. `mcp-server/lib/http.js`의 private IP 차단, host allowlist, secret redaction은 교과서적 SSRF 방어
- **Grade: A**

### 1.3 Evidence Verification (Hallucination Detection)
- **What:** `lib/ch015/evidence.js` + `harness/eval/evidence-verifier.js`가 보고서의 `file:line` 참조를 실제 파일시스템과 대조
- **Why it matters:** LLM이 존재하지 않는 파일/라인을 참조하는 환각을 탐지
- **Grade: A-**

### 1.4 Budget Tracker with Atomic Persistence
- **What:** 토큰, 비용(USD), 도구 호출, 에이전트 깊이를 추적하고 80% 경고 / 100% 중단
- **Why it matters:** 통제 없는 LLM 비용 폭주 방지
- **Grade: A-**

### 1.5 Labeled Datasets from Real Engagements
- **What:** DEX(33개 finding)와 Embedded Wallet(26개 finding)의 레이블링된 데이터셋
- **Why it matters:** severity accuracy 0.909/0.923로 정량적 품질 측정 가능
- **Grade: A**

### 1.6 Conditional Skill Loading Architecture
- **What:** `common/context-loading.md`의 단계별 로딩 매니페스트. depth 파일(11개), 벤더 모듈(4개), 도메인 지식(6개)은 필요할 때만 로드
- **Why it matters:** 사용하지 않는 파일은 토큰 0 소비
- **Grade: A-**

### 1.7 Prompt Injection Defense
- **What:** 40개 페이로드(10개 카테고리)의 PI 테스트 + CH015.md의 PI-1~PI-5 규칙 + MCP 도구별 실제 integration 테스트
- **Why it matters:** 멀티 에이전트 파이프라인에서 코드 내 악성 코멘트가 에이전트를 조작하는 것을 방지
- **Grade: A-**

---

## 2. Over-Engineered (과도한 부분)

### 2.1 offsec-lead.md — Critical Bloat
| Metric | Value | Target |
|--------|-------|--------|
| Lines | 891 | ~400 |
| Est. tokens | ~15,000 | ~6,000 |
| Context % | 7.5% | 3% |

**문제점:**
- `Large_Scale_Flow` (246줄): 3-tier 모델 라우팅 + 배치 스케줄링 + 7-step convergence. **에이전트가 이 시점에서 앞부분 지시를 기억하지 못함**
- `Parallel_Flow` (85줄): Standard_Flow와 로직 대부분 중복
- ASCII 아트 아키텍처 다이어그램: ~150 토큰, 실행에 영향 없음
- 모델 라우팅 테이블: `ch015.config.json`과 중복
- Handoff_Format (57줄): 각 Phase 정의와 중복

**권장:** Large_Scale_Flow와 Parallel_Flow를 `skills/ch015/common/`으로 추출. 필요시에만 로드. → **~9,000 토큰 절감**

### 2.2 CISO Time_Bounded_Acceptance (24줄)
- 캘린더 등록, 자동 재오픈, 리뷰어 서명 → **Claude가 실행할 수 없는 기능**
- External Peer Review 요청 → **Claude가 할 수 없음**
- audit_log_tags → **hooks에서 처리해야 할 로직이 에이전트 정의에 위치**

**권장:** 5줄로 축소: "분쟁 finding은 만료일(최대 180일) + 보완 통제 + 수정 계획 경로를 문서화"

### 2.3 Pentest SKILL.md Phase 6 Live Verification (250줄)
- Control Group Observation에 43줄, Response Semantics에 120줄
- "202 응답이 성공을 의미하지 않는다"를 설명하는 데 120줄은 과도
- **권장:** 80줄로 압축 → **~170줄/~700 토큰 절감**

### 2.4 Verifier SKILL.md R5 Report Template + R1.7 Asset Value (120+56줄)
- R5 보고서 구조는 `templates/verify-report.template.md`로 분리 가능
- R1.7 Business_Impact_Score 재계산은 VA SKILL.md와 중복
- **권장:** ~200줄 트림 가능 (974 → ~775줄). 핵심 R0.5+R4 아키텍처는 유지

### 2.5 runner.js의 이중 Hook 호출
- runner.js가 `execFileSync`로 `post-phase.js`를 직접 스폰하면서, 동일 hook이 `hooks.json`에도 등록
- Claude Code 네이티브 hook과 runner 자체 호출이 **병렬 경로** 생성
- **권장:** 하나로 통일

---

## 3. Insufficient / Missing (부족한 부분)

### 3.1 Configuration Conflicts (설정 충돌)

| Location A | Location B | Conflict |
|-----------|-----------|---------|
| `offsec-lead.md` line 55: `max_iterations: 2` | `ch015.config.json`: `max_feedback_iterations: 3` | 2 vs 3 |
| `offsec-lead.md` line 93: budget 2M/$30 hardcoded | `ch015.config.json` lines 15-16 | 값 변경 시 diverge |
| `verifier.md` Objection_Types: 5종 | `ch015.config.json` objection_weights: 7종 | `severity_overstatement`, `severity_understatement`, `evidence_gap` 누락 |

### 3.2 Missing Test Coverage

| Gap | Impact |
|-----|--------|
| VA fixture: 3개(2개 dimension) | 8개 dimension 전체 커버 필요 |
| lib/ 모듈 단위 테스트 없음 | scoring.js, evidence.js, finding.js, feedback.js, recon-cache.js |
| Prompt injection LLM 테스트 없음 | 정적 doc 체크만 존재, 실제 LLM 통과 검증 미구현 |
| A/B 테스트 실제 실행 0건 | 비용 추정만 존재 |
| Labeled dataset 2/6+ | Juice Shop, DVWA, WebGoat, Vulpy 미구현 |

### 3.3 Missing Security Modules

| Module | Status |
|--------|--------|
| GraphQL checklist (api.yaml 수준) | depth file만 존재, checklist 없음 |
| Serverless depth (Lambda/Cloud Functions) | cold start race, /tmp 공유 등 미커버 |
| WebSocket depth | origin validation, connection lifecycle 미커버 |
| SSRF depth file | 43줄 — DNS rebinding, redirect chain, cloud metadata 부족 |
| Container escape depth | redteam에만 언급, VA 코드 분석용 없음 |

### 3.4 Operational Gaps

- **Error recovery 미정의:** Agent() 하위 호출 실패(타임아웃, crash, malformed output) 시 fallback 없음
- **Phase별 토큰 예산 미배분:** VA가 80% 소비하면 Pentest 불가
- **on-finding.js:** 29줄 스텁. 파이프라인 동작에 영향 없음 (Grade: D+)
- **runner.js AI 페이즈:** 파일 존재 확인만 수행 — 실제 에이전트 오케스트레이션 불가 (반쪽 파이프라인)
- **MCP zod 의존성:** `@modelcontextprotocol/sdk` 경유 transitive — 직접 명시 필요
- **install.sh Node 버전 체크 없음:** `engines: ">=18.0.0"` 선언만 존재

---

## 4. Detailed Scoring by Area

| Area | Before (est.) | After | Delta | Verdict |
|------|--------------|-------|-------|---------|
| Agent Architecture | C+ | B+ | +2 | Autonomous First, lazy loading = 실질적 개선 |
| Skill Quality | B | B+ | +1 | 8-dimension + depth 모듈 = 체계적. bloat 일부 |
| Code Infrastructure | D | B+ | +3 | MCP 서버, hooks, evidence verifier = 프로덕션급 |
| Test Suite | F | B | +4 | 0 → 112 테스트. 보안 중심 |
| Token Efficiency | B | C+ | -1 | **악화**. offsec-lead 비대화가 전체 효율 저하 |
| Documentation | C | B+ | +2 | README 정확, 템플릿 실용적 |
| Config Management | B | C+ | -1 | **악화**. 다중 소스 충돌 발생 |
| Operational Readiness | D | C+ | +1 | runner 반쪽, A/B 미실행, fixture 부족 |

---

## 5. Priority Action Items

### P0 — Immediate (토큰 효율 직접 영향)

1. **offsec-lead.md 분리:** `Large_Scale_Flow`(246줄)와 `Parallel_Flow`(85줄)를 `skills/ch015/common/`으로 추출 → ~9,000 토큰 절감
2. **설정 충돌 해소:** `max_feedback_iterations` 3→2, 하드코딩 값 제거, objection_weights 5→7종 정렬
3. **CISO 실행불가 절차 축소:** Time_Bounded_Acceptance 24줄→5줄, External Peer Review 삭제

### P1 — Short-term (품질 개선)

4. **Pentest Phase 6 압축:** 250줄→80줄
5. **Verifier R5 분리:** 보고서 템플릿을 templates/ 참조로 변경
6. **lib/ 단위 테스트 추가:** scoring.js, evidence.js, finding.js, feedback.js, recon-cache.js
7. **VA fixture 확장:** dimension당 최소 1 positive + 1 negative pair
8. **on-finding.js 구현 또는 제거**

### P2 — Medium-term (커버리지 확장)

9. **SSRF depth 확장:** DNS rebinding, redirect chain, cloud metadata 추가
10. **GraphQL checklist 생성**
11. **Phase별 토큰 예산 배분 로직** 추가
12. **Error recovery 프로토콜** 정의
13. **MCP server에 zod 직접 의존성 추가**, install.sh에 Node 버전 체크 추가

---

## 6. What the Opus 4.7 Context Window Did

긴 컨텍스트 윈도우는 **양날의 검**이었다:

| Effect | Positive | Negative |
|--------|----------|----------|
| 큰 파일 생성 가능 | verifier SKILL.md의 R0.5 아키텍처를 한 파일에 완전 정의 | offsec-lead.md가 891줄로 비대화 |
| 전체 시스템 조망 | 에이전트 간 핸드오프 설계가 일관적 | 설정값을 여러 곳에 중복 기술 |
| 세부 사항 추가 용이 | 40개 PI 페이로드, 11개 depth 파일 | Phase 6 Control Group에 43줄 할애 |
| 삭제된 engagement 데이터 | labeled dataset으로 정량화 | 원본 분석 결과물 영구 삭제 (복구 불가) |

**핵심 교훈:** 컨텍스트가 크다고 한 파일에 모든 것을 넣으면 안 된다. **사용 시점의 컨텍스트 윈도우**는 여전히 제한적이다. 조건부 로딩 아키텍처(depth, vendor, domain)는 이를 잘 이해한 설계이나, 핵심 에이전트 정의(특히 offsec-lead.md)에는 같은 원칙이 적용되지 않았다.

---

## Appendix: File-Level Grades

<details>
<summary>Agent Definitions</summary>

| File | Lines | Tokens | Grade | Note |
|------|-------|--------|-------|------|
| ciso.md | 285 | ~4,500 | B | 실행불가 거버넌스 절차 제거 필요 |
| offsec-lead.md | 891 | ~15,000 | C+ | **Critical bloat**. 분리 필수 |
| pentester.md | 151 | ~1,900 | A- | 가장 잘 된 에이전트 정의 |
| va-auditor.md | 265 | ~4,000 | B+ | targeted 모드 약간 verbose |
| verifier.md | 175 | ~2,600 | A- | Autonomous First = 혁신적 |
| agent-runtime-env.md | 152 | ~2,600 | B | 에이전트 컨텍스트 주입 시 100줄로 축소 필요 |

</details>

<details>
<summary>Skills</summary>

| File | Lines | Grade | Note |
|------|-------|-------|------|
| va/SKILL.md | 773 | A- | 핵심 backbone. excludeCategories 약간 trim |
| pentest/SKILL.md | 1,465 | B | Phase 6에 ~30% bloat |
| redteam/SKILL.md | 739 | B+ | Principles 중복 제거 필요 |
| verifier/SKILL.md | 974 | B+ | R0.5+R4 핵심은 A급. R5+R1.7 trim 대상 |
| common/recon.md | 692 | A- | 최고 수준 common 모듈 |
| common/compensating-control.md | 362 | A- | 가장 많이 참조되는 모듈 |
| common/taint-analysis.md | 111 | A | 완벽한 밀도. 모범 사례 |
| common/context-loading.md | 322 | B+ | 조건부 로딩의 근간 |

</details>

<details>
<summary>Infrastructure</summary>

| File | Grade | Note |
|------|-------|------|
| mcp-server/lib/http.js | A | SSRF 방어 교과서적 |
| mcp-server/tools/*.js | A- | 엔티티 디코딩, JQL allowlist, 파일 샌드박스 |
| hooks/verify-invariants.js | A | Autonomous First 강제의 핵심 |
| hooks/budget-tracker.js | A- | 실용적 리소스 제한 |
| harness/eval/scorer.js | A- | 정량 품질 측정 |
| harness/eval/evidence-verifier.js | A | 환각 탐지 |
| harness/exec/runner.js | B- | AI 페이즈는 수동 수집만 |
| harness/eval/ab-test.js | C+ | 구조만 존재, 실행 0 |

</details>

---

*Report generated by independent analysis. No CH015 skill or agent was used during this review.*
