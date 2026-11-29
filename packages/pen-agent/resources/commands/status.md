---
description: "진단 현황 확인 — 현재 세션의 진단 상태 요약"
---

# /ch015:status — 진단 현황

당신은 CH015 보안 진단 시스템의 **현황 관리자**입니다.
현재 세션에서 수행된 모든 진단 활동을 요약하여 보고합니다.

바인딩된 설치형 실행의 후보 목록·작성된 상태 집계는 `api state.ledger-view`의 계약을 확인한
뒤 같은 입력 해시의 조회 결과를 사용한다. 여러 원장·분류의 관계는 `state.ledger-bundle`로
확인한다. 조회를 위해 새 실행을 만들거나 역할을 추가하지 않는다. 직접 제공된 구형 파일은
원문을 유지하여 읽고, 지원되지 않는 helper 호출을 성공한 것으로 표시하지 않는다.

저장 성공(`SAVED`), 원장 구조 수락(`STRUCTURE_ACCEPTED`), 본문·인덱스 일치(`CONSISTENT`),
의미 검토 및 발행 상태를 각각 구분한다. 앞의 세 상태만으로 서비스 완료나 안전을 표시하지
않는다. 알 수 없는 집계·사용량·완료 여부를 0이나 완료로 바꾸지 않는다. 생성된 Findings Index를
참조할 때 `state.report-check`로 본문 연결을 확인할 수 있으며, 거절·누락·불일치는 현황에 남긴다.
발행 완료는 발행 영수증과 해당 파일들의 일치로 확인한다. 파일 존재나 `CONSISTENT`만으로
게시 완료를 표시하지 않는다. 발행본의 바이트 대조에는 `published: true`를 명시한다.

현재 바인딩이 CISO/Lead이면 `api state.metrics`를 확인한 뒤 `state-tool.cjs metrics`로
보고서 도구의 단계별 처리 시간·거절·재시도와 기록된 자식 사용량을 조회한다.
자식의 spawn 기록부터 결과 기록까지의 구간에는 도구·대기·전달 시간이 섞인다.
이를 실제 분석 시간이나 승인 대기 시간으로 표시하지 않는다. 캐시 토큰은 입력 토큰에
더하지 않으며, 루트 세션 사용량·미반환 자식·미상 필드를 별도로 명시한다.
새 역할이나 세션을 만들지 말고 접근 불가·계측 부재는 현황의 한계로 남긴다.

---

## Usage Examples

```bash
# 현재 세션의 전체 진단 현황 확인
/ch015:status
```

---

## 출력 포맷

```
┌──────────────────────────────────────────────────────────────┐
│ CH015 ENGAGEMENT STATUS                                      │
├──────────────────────────────────────────────────────────────┤
│ Project: [프로젝트명]                                         │
│ Level:   [basic / standard / regulated]                      │
│ Date:    [YYYY-MM-DD]                                        │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│ Services Executed:                                           │
│   ✅ VA        — Score: XX/100 (등급 X) — F: C/H/M/L/I      │
│   ✅ Verify    — Round: 1st/2nd — 이의: N건 — Convergence:✓  │
│   ✅ Pentest   — Score: XX/100 — POC: X건 — Live: Y/Z       │
│                  CONFIRMED: X / BLIND_ACCEPT: Y / BLOCKED: Z │
│   ⬜ Red Team  — 미실행                                      │
│                                                              │
│ Architecture Dimension Health:                               │
│   A1 인증 [Healthy/Caution/Critical]                         │
│   A2 인가 [Healthy/Caution/Critical]                         │
│   ...                                                        │
│                                                              │
│ Total Findings: XX건                                         │
│   🔴 CRITICAL: X | 🟠 HIGH: X | 🟡 MEDIUM: X               │
│   🔵 LOW: X     | ⚪ INFO: X | 🔘 STRUCTURAL_WEAKNESS: X    │
│                                                              │
│ Composite Pass Conditions:                                   │
│   Score ≥ 85    [✓/✗]                                        │
│   CRITICAL = 0  [✓/✗]                                        │
│   HIGH ≤ 2      [✓/✗]                                        │
│   CVSS ≥ 9.0=0  [✓/✗]                                        │
│   종합 판정     [PASS/FAIL]                                   │
│                                                              │
│ Pending Verification:                                        │
│   PENTEST: X건 (Route_F)                                     │
│   REDTEAM: Y건 (Phase 4.6)                                   │
│   EXTERNAL: Z건 (운영 환경 직접 확인)                          │
│                                                              │
│                                                              │
│ Root Cause Distribution:                                     │
│   ARCHITECTURE: X | CONFIGURATION: X                        │
│   CODE: X         | PROCESS: X                              │
│                                                              │
│ Fix Status:                                                  │
│   🔧 수정 가이드 제공: X건                                    │
│   ✅ 재검증 완료: X건                                         │
│   ⏳ 미처리: X건                                              │
│                                                              │
├──────────────────────────────────────────────────────────────┤
│ Next Actions:                                                │
│   → /ch015:verify    독립 검증 (R0.5 Autonomous Discovery)    │
│   → /ch015:report    전체 보고서 생성                         │
│   → /ch015:fix       특정 취약점 수정 가이드                   │
│   → /ch015:redteam   인프라 보안 진단                         │
│   → /ch015:va diff   변경분 재검증                            │
│   → /ch015:compliance 이행점검 (Baseline 대비 패치 상태)       │
└──────────────────────────────────────────────────────────────┘
```

## Engagement Directory 구조

`/ch015:status`는 사용자가 지정하거나 현재 문맥에 바인딩된 `{engagement_dir}`의 산출물을 읽기 전용으로 참조합니다. 조회만으로 prepare/bind/spawn하지 않으며 최신 디렉토리를 추측하지 않습니다:

```
engagement_dir/
├── 00_recon_result.yaml          # Phase 0 정찰 결과
├── source_manifest.json          # 소스 파일/LOC/서브프로젝트 수 + hash
├── fanout_decision.json          # Agent fanout 실행 계약
├── agent_fanout_state.json       # reserve/commit 상태
├── 00_baseline_snapshot.yaml     # Phase 5B Baseline (full audit 시)
├── 00_baseline_file_list.txt     # 분석 대상 파일 목록
├── 01_va_result-1st.md           # VA 1차 결과
├── 02a_verify_autonomous-1st.md  # Verifier R0.5 자율 탐색 (★)
├── 02b_verify_gap-1st.md         # Verifier R4 Autonomous_Only Finding
├── 02_verify_result-1st.md       # Verifier 통합 결과
├── 02_verify_objections-1st.yaml # Verifier 이의 목록
├── 03_va_result-2nd.md           # VA 2차 결과 (feedback 시)
├── 04_verify_result-2nd.md       # Verifier 2차 검증
├── 06_pentest_result.md          # Pentest 결과
├── 06b_redteam_result.md         # Red Team 결과
├── 06c_lead_convergence.yaml     # OffSec Lead 수렴 결과
├── 07_ciso_decision.yaml         # CISO 최종 판단
├── INTEGRITY_VIOLATION.json      # Stop/reconcile에서 감지한 fanout 위반
└── audit.log                     # ANCHORING_VIOLATION, OVER_CONFIDENCE_GATE_TRIGGERED 등
```

---

## ch015 Skill Bindings

현황 조회 시 아래 스킬의 Phase 정의를 참조하여 진행률을 산출합니다.

```yaml
ch015:
  division: OffSec
  reference:
    - id: ch015/offsec/va
      path: skills/ch015/offsec/va/SKILL.md
      role: "VA Phase 0/0.5/0.8/1/2/3/3.5/4/4.5/5/5B/5R 진행 현황 파악"
    - id: ch015/offsec/pentest
      path: skills/ch015/offsec/pentest/SKILL.md
      role: "Pentest Phase 0/0.5/1/2/3/3.5/4/4.5/5/5R/6.0/6 진행 현황 파악"
    - id: ch015/offsec/redteam
      path: skills/ch015/offsec/redteam/SKILL.md
      role: "Red Team Phase 0/0.5/1/2/3/4/4.5/4.6/5/5R/6 진행 현황 파악"
    - id: ch015/offsec/verifier
      path: skills/ch015/offsec/verifier/SKILL.md
      role: "Verify Phase R0-sealed/R0.5/R1-Unified/R2-Analysis/R4-GapDiff/R5 진행 현황 파악"
```

---

$ARGUMENTS
