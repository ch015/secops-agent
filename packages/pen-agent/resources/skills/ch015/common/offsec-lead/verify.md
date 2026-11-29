> 로드 시점: Standard_Flow Phase 2, 그룹/라운드별 Autonomous First. [진입점](../../../../agents/offsec/offsec-lead.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## verify

설치형 실행은 [공통 실행 계약](../../../../scripts/install/native-execution.md)을 따른다.
아래 Agent 예시는 Lead prepare → root dispatch → 동일 Lead 결과 수신으로 해석한다.
4/8개 그룹은 총 작업 수이며 실제 동시 생성 수는 root의 가용 슬롯에 맞춘다.

```yaml
Standard_Flow:
  # ─────────────────────────────────────────────────────────────
  # Phase 2: Verify — 독립 Agent 세션 (Autonomous First)
  # ─────────────────────────────────────────────────────────────
  # 설계 변경 (2026-04-17):
  # Verifier는 VA 보고서를 읽기 전에 먼저 Autonomous Discovery(R0.5)를
  # 수행하여 02a_verify_autonomous-<round>.md를 생성해야 한다. Lead는 초기
  # Verifier 작업에 VA 보고서/인덱스/ledger 경로를 넣지 않는다.
  # 참조: skills/ch015/offsec/verifier/SKILL.md — Invariants I1/I2/I3
  # ─────────────────────────────────────────────────────────────
  Phase_2_Verify:
    # Verify는 Phase 1 VA의 fanout 결정과 동일 스킴으로 생성한다(fanout_decision.json.verify):
    #   va.mode == sequential → 단일 Verifier (execution_sequential)
    #   va.mode == grouped    → 4 Verifier 그룹별 병렬 (execution_grouped; auth/data/config/availability)
    #   va.mode == full       → 8 Verifier (차원별, grouped와 동일 패턴 확장)
    # 각 Verifier는 자기 그룹 차원만 Autonomous-first로 검증한다. ⚠️ 그룹 간 중복 제거와
    # 취약점 그룹핑은 Verifier가 아니라 Phase 5 수렴에서 offsec-lead가 전담한다
    # (folding_rules + candidate-ledger cluster 시더 + report-gate). Verifier는 자기 그룹
    # 결과만 독립 산출한다.
    execution_sequential: |
      (va.mode == sequential일 때) 단일 Verifier:
      먼저 fanout reserve:
        Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js reserve \
          --phase verify --role verifier --count 1`)
      Agent({
        subagent_type: "verifier",
        prompt: <<VERIFY_PROMPT>>,   # group_id 없음, 초기 프롬프트에 봉인 경로 없음
        description: "독립 검증 Verify (Autonomous First)"
      })
      완료 후 fanout commit:
        Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js commit \
          --reservation {reservation_id} --artifacts 02_verify_result-1st.md`)
    execution_grouped: |
      (va.mode == grouped일 때) 그룹 수 N(=4)만큼 Verifier 병렬:
      먼저 fanout reserve (count = fanout_decision.verify.initial_agents):
        Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js reserve \
          --phase verify --role verifier --count 4`)
      4개 Verifier 요청을 준비해 root에 반환한다. root가 가용 슬롯에 맞춰 배치 실행한다.
      각 그룹 gid ∈ {auth,data,config,availability}:
        Agent({
          subagent_type: "verifier",
          prompt: <<VERIFY_GROUP_PROMPT(gid)>>,
          description: "Verify {gid} group (Autonomous First)"
        })
      완료 후 fanout commit:
        Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js commit \
          --reservation {reservation_id} \
          --artifacts 02_verify_result-1st-auth.md,02_verify_result-1st-data.md,02_verify_result-1st-config.md,02_verify_result-1st-availability.md`)
    execution_full: |
      (va.mode == full일 때) 8 Verifier를 차원별 병렬. gid ∈ fanout_decision.verify.allowed_groups
      (= a1..a8). execution_grouped와 동일 패턴이되 그룹 식별자가 차원이다:
      reserve --count 8 → 8개 Verifier 병렬(각 gid=a1..a8, AGENT_VERIFY_GROUP={gid}) →
      commit --artifacts 02_verify_result-1st-a1.md,…,02_verify_result-1st-a8.md.
      ⚠️ gid가 verifier마다 고유해야 02a/결과 산출물이 충돌하지 않는다(접미 필수).
      R0.5 게이트 통과 후 각 Verifier가 확인할 VA 보고서는 "01_va_result-1st-{gid}.md"
      (VA execution_full이 생성하는 차원별 보고서 — Phase 1 네이밍 계약과 일치).
    prompt_구성: |
      ▸ 단일(VERIFY_PROMPT) 또는 그룹(VERIFY_GROUP_PROMPT(gid)) 공통:
      - target_source_path: 대상 소스코드 경로 (R0.5 자율 탐색에서 사용)
      - engagement_dir, recon_summary
      ▸ 그룹 전용(VERIFY_GROUP_PROMPT(gid)) 추가:
      - group_id: gid
      - focus: 해당 그룹의 2차원만 (VA 그룹과 동일 매핑: auth=A1,A2 / data=A3,A4 / config=A5,A6 / availability=A7,A8)
      - ⚠️ Agent 환경에 AGENT_VERIFY_GROUP={gid} 를 전달한다(게이트가 그룹별 02a를 확인).
      ▸ R0.5 게이트 통과 후의 입력 (초기 프롬프트에서 제외):
      - 단일: 01_va_result-1st.md
      - 그룹/차원: 01_va_result-1st-{gid}.md
      - 필요 시 01_va_findings_index-1st.yaml, 01_va_raw_findings_ledger-1st.yaml
      Lead는 이 경로들의 실제 산출물 존재를 확인한다. 예외 경로는 게이트 통과 후
      같은 Verifier에게 follow-up으로 전달한다.
      명시 지침(공통, {gid}는 그룹 모드에서만):
        "1단계: Phase R0.5 (Autonomous Discovery, 그룹 모드는 자기 그룹 차원 한정)를 수행하고
                  native 계약의 .draft.md를 작성하고 finalize-autonomous로
                  {engagement_dir}/02a_verify_autonomous-1st{-gid}.md 및 영수증을 확정할 것.
                  응답의 autonomous.ingestion_allowed=true를 확인할 것. 유실/재개 시 native.status로 재검사하며 Lead 전용 gate 명령은 호출하지 말 것.
         2단계: 자기 round/group 완료 게이트 통과 후에만 Phase 1 이름 계약에 맞는
                  자기 VA 산출물 경로를 확인하고 Read 하여
                  Verifier SKILL.md의 Phase 구조 전체를 따를 것:
                  R1-Unified(R0 포함) → R2-Analysis(R2/R3/R3.5) → R4-GapDiff → R5.
                  각 단계 진입 전에 진입점 표의 해당 참조 전체를 읽을 것.
         차단된 Read는 SEALED_READ_BLOCKED로 기록하고 R0.5를 계속할 것. 실제 내용이 노출되면 ANCHORING_VIOLATION으로 중단하고 새 세션을 요청할 것."
      ⚠️ VA 보고서 전문을 프롬프트에 포함하지 않는다.
    agent_return: |
      각 Verifier(그룹별 1개) 반환 메시지에 아래만 포함:
      - group_id: gid (그룹 모드) / 없음(단일)
      - autonomous_summary: {finding_candidates, dimensions_covered}
      - objection_count, objections: [{finding_id, type, reason, instruction}]
      - new_findings: 누락 후보 목록 (R4 Autonomous_Only)
      - omission_audit, classification_completeness, over_confidence_gate, convergence_ready
      - dependency_graph, severity_sensitivity, adjusted_score (R2/R3/R3.5 결과)
      - storage_paths (그룹 모드는 -{gid} 접미):
          - 02a_verify_autonomous-1st{-gid}.md
          - 02_verify_result-1st{-gid}.md
          - 02b_verify_gap-1st{-gid}.md
          - 02_verify_objections-1st{-gid}.yaml
      이의 0건이어도 objections: [] 파일을 생성해 storage_paths에 포함한다.
    gate: |
      각 그룹(또는 단일) Verifier 반환마다:
      (a) 해당 그룹의 02a 완료 게이트 확인 (새 native 계약: 초안 확정 + 최종 파일 해시 영수증; Invariant I1)
      (b) R1.2 taint re-trace 결과 포함 확인 (CRITICAL/HIGH Finding)
      (c) R4 gap diff 카운트 보고 확인
      (d) Raw candidate omission audit 포함 확인
      (e) R2 의존성·R3 민감도·R3.5 재계산 결과 및 R5 보고서 확인
          Finding 0건이면 해당 없음의 근거와 점수 재계산 결과를 기록한다.
      grouped일 때: N개 Verifier 전부 (a)~(e) 통과해야 Phase 3로 진행.
    # ── I1 결정론화 (설계 A 능동 게이트) ────────────────────────────
    # Verifier가 자기 R1 진입 직전에 검사하며 Lead는 결과 수신 후 다시 확인한다.
    # Lead가 실행 중인 자식의 도구 호출 사이에 직접 끼어드는 구조가 아니다.
    entry_gate_active: |
      각 Verifier는 R1(VA 보고서 Read) 진입 직전에 finalize-autonomous 응답의
      autonomous.ingestion_allowed=true와 자기 round/group을 확인한다. 응답 유실/재개는
      native-agent.cjs status로 재검사한다. 이 명령은 봉인 읽기와 같은 완료 조건을 사용한다.
      gate verify-invariants check는 CISO/Lead만 실행한다. Lead가 결과 수신 후 별도로 확인하며,
      이 전용 명령을 Verifier의 작업 지시로 복사하지 않는다.
      아래 직접 환경변수 예시는 legacy/harness 전용이다:
        Bash(`AGENT_ROLE=verifier AGENT_ENGAGEMENT_DIR={engagement_dir} AGENT_VERIFY_ROUND={r} \
          AGENT_VERIFY_GROUP={gid} node hooks/verify-invariants.js check {engagement_dir} {r} {gid}`)
        # gid는 그룹 모드에서만. 단일 모드는 AGENT_VERIFY_GROUP/{gid} 생략 → 02a_verify_autonomous-{r}.md 확인.
        # AGENT_* prefix는 verify-invariants node 프로세스 자신이 직접 읽음 → 자식 프로세스 유효.
        - exit 0 → 해당 그룹 02a 완료 확인됨. R1 진입 허용.
        - exit 2 → R0.5 미완료 → 세션을 유지하고 초안/완료 메타데이터를 보완한 뒤 재실행. 빈 파일 생성으로 해소하지 않는다.
      # Native source-tool은 읽기 전에 봉인 게이트를 능동 재검사한다.
      # 일반 shell/도구 경로 전체의 자동 보호를 주장하지 않으며 observe 한계를 기록한다.
    storage:
      # 단일 모드 (접미 없음) / 그룹 모드는 그룹마다 -{gid} 접미.
      - "02a_verify_autonomous-1st{-gid}.md"
      - "02_verify_result-1st{-gid}.md"
      - "02b_verify_gap-1st{-gid}.md"
      - "02_verify_objections-1st{-gid}.yaml"

```
