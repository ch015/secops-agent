> 로드 시점: Standard_Flow Phase 5, 수렴 산출물과 능동 발행 게이트. [진입점](../../../../agents/offsec/offsec-lead.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## convergence-gates

수렴 후 발행 초안은 [원장 기반 보고서 계약](../report-artifacts.md)으로 작성한다.
최종 선택한 원장과 분류를 명시하고 `publication-sections.json`에서
`publication-draft.md` + `publication-findings-index.yaml`을 함께 생성·저장한다.
Lead의 수렴 판단과 아래 필수 게이트는 유지한다. `state.metrics`로 보고서 처리 시간·차단 단계를
확인하되, 자식의 기록 구간을 순수 분석 시간으로 해석하거나 미상 사용량을 0으로 보고하지 않는다.

```yaml
Standard_Flow:
  # ─────────────────────────────────────────────────────────────
  # Phase 5: Convergence — OffSec Lead가 자신의 독립 세션에서 직접 수행
  # ─────────────────────────────────────────────────────────────
  Phase_5_Convergence:
    실행_주체: "OffSec Lead가 자신의 독립 세션에서 직접 수행 (추가 Agent 위임 아님)"
    action: |
      각 Phase의 결과 파일을 Read하여 필요 섹션만 로드한 뒤 수렴 기록을 생성한다.
      OffSec Lead의 컨텍스트는 경량(~20K)이므로 파일 읽기에 충분한 여유가 있다.

      # ── {raw_findings_ledger} 해석 규칙 (정상호출 보장) ───────────────────────
      # feedback가 일어나면 03_va_raw_findings_ledger-<ordinal>.yaml(2nd, 3rd …)이 생기며
      # 각 라운드 ledger는 "전체 후보"(보강 보고서 + 원본 보존)다(va-auditor.md feedback 계약).
      # {raw_findings_ledger}는 항상 **존재하는 최고 라운드의 raw ledger**로 해석한다:
      #   feedback 없음 → 01_va_raw_findings_ledger-1st.yaml
      #   feedback N회 → 03_va_raw_findings_ledger-{최고 ordinal}.yaml
      # 이 단일 전량 ledger 위에서 Step 0 클러스터 시드와 게이트(a~d)를 모두 돌린다.
      # ⚠️ 옛 라운드(01 또는 하위 03) ledger로 시더/게이트를 돌리면 후보 누락 → 중복 정리·점수 검증이
      #    부분집합만 보게 되므로 금지.
      로드 순서:
      1. Raw Findings Ledger ({raw_findings_ledger} = 최고 라운드 전량 ledger) — 전체 후보와 상태
      2. VA Findings Index (최고 라운드의 _findings_index-*.yaml) — 최종 Finding 목록 + 심각도 + 건수
      3. Verify 조정 사항과 omission audit (02/04 파일).
         ⚠️ grouped verify면 그룹별 산출물을 전부 로드한다:
         02_verify_result-1st-{auth,data,config,availability}.md 와 02b_verify_gap-1st-*.md.
         각 그룹의 Autonomous_Only(V-xxx)·objection을 모두 수렴 후보 집합에 합류시킨 뒤
         folding_rules로 그룹 간 중복·취약점 그룹핑을 수행한다(grouping은 여기서만).
      4. Pentest Plan + 에스컬레이션 결과 (06 파일의 scenario coverage / Route_F 섹션)
      5. Red Team 에스컬레이션 결과 (06b 파일의 Phase 4.6 섹션)
      ⚠️ VA 보고서 전문이 아닌 Findings Index를 먼저 로드한다.
      특정 Finding 상세가 필요하면 인덱스의 report_line_start/end로 선택 Read한다.
      Verify/Pentest/RedTeam 결과도 해당 섹션만 선택적으로 Read한다.
      v2 후보는 docs/analysis-contract.md의 현재 경로·공격자 제어·실효 방어 계약을 보존한다.
      새 Verifier 후보는 먼저 통합 raw ledger에 합류시켜 raw/classification ID 집합을 일치시킨다.
      먼저 `api state.convergence-prepare`로 조립 계약을 조회한다. Lead가 검토한 분류·심각도·사유와
      equivalence_review를 별도 `06c_convergence_decisions.yaml`에 작성한다. final_classification에는
      모든 canonical candidate_id를 한 번씩 포함하되 변경하지 않은 필드는 원장에서 보존되므로 생략한다.
      수집/검토 기록은 실제 산출물의 관찰·수행자·판정을 연결하며 새 digest 필드는 직접 계산하지 않는다.
      `state.convergence-prepare {"decisions":"06c_convergence_decisions.yaml"}`를 기본 조립·검사 경로로 쓴다.
      반환된 input_sha256/expected_sha256로 save:true를 호출해 분류를 조건부 저장한다.
      도구는 원본 평가 보존, v3 항목 확장, raw/실제 병합 digest 계산과 증거 보완 검사를 담당한다.
      API가 반환한 argv_prefix를 사용한다. helper의 구체적 호출 형식은 docs/analysis-storage.md를 따른다.
      checks.ok와 evidence_followup을 확인하고, 미완료 작업만 작성 역할에 돌려보낸다.
      PREPARED_WITH_ISSUES/SAVED_WITH_ISSUES는 exit 2이며 저장됐더라도 수렴 완료가 아니다.
      같은 입력으로 실패한 검사를 반복하거나 digest/merge 구현을 읽어 임시 생성기를 만들지 않는다.
      기존 digest가 stale이면 영향받은 판단을 재검토한 뒤 새 결정을 작성한다. 예전 완료 기록은 보존한다.
      미연결 F-ID/합성 ID를 임의 후보로 바꾸거나 모든 후보에 자동 KEEP을 부여하지 않는다.
      최종 digest 확정 전에 위 조립 결과 또는 native API gate.evidence-followup으로 증거 보완 기록을 확인한다.
      이의 0건 요약으로 생략하지 않는다. feedback.md의 읽기 전용 보완 계약에 따라
      미완료 task를 검토하고, 확인/반증/사유 있는 보류를 구분한다. 모든 라운드의 이의는
      publication 입력 해시에 포함되며 뒤 라운드의 빈 이의 목록이 이전 이의를 지우지 않는다.
      evidence_followup/final_severity 변경도 후보 digest를 바꾸므로 검토한 변경을 조립 도구에 전달한다.
      reviewed_input_digest는 원본 후보, equivalence_review.reviewed_candidates는 실제 병합 결과를
      각각 기준으로 계산한다. 도구의 해시 연결이 실질 검토나 독립성 인증을 대신하지 않는다.
      충돌은 assessment_resolutions의 근거로 해소한다.
      파일/줄 위치가 같다는 이유만으로 병합하지 않고, 모든 반증과 affected_instances를 보존한다.
      convergence-rules의 severity_adjudication에 따라 Lead가 관점별 전제·영향·근거를 비교한다.
      equivalence_review의 rationale과 최종 분류의 reason/evidence_basis에 원래 평가와
      최종 심각도 선택 사유를 남긴 뒤 digest를 확정한다. 최고 severity 자동 채택이나
      관점 차이만으로 DISPUTED 처리하지 않는다. 구조 게이트 통과 후에도 판단 근거를 확인한다.
    includes:
      - "VA/Verify 확정 Finding 목록"
      - "Pentest Route_F 검증 결과 → Unverifiable_HTTP 재분류 반영"
      - "Red Team Phase 4.6 검증 결과 → Unverifiable_Infra 재분류 반영"
      - "검증 결과에 따른 심각도 재조정 → Security Score 재산출"
      - "Lead의 관점별 심각도 판단 기록 — 원본 평가·서로 다른 전제·확인 근거·최종 선택 사유 보존"
      - "Unverifiable_External 잔여 항목 → 최종 보고서에 '운영 환경 확인 필요'로 기록"
      - "모든 raw candidate를 CONFIRMED/DOWNGRADED/FOLDED_INTO/BACKLOG/EXCLUDED/PENDING_PENTEST/PENDING_EXTERNAL/FALSE_POSITIVE/OUT_OF_SCOPE/DISPUTED 중 하나로 분류"
      - "DOWNGRADED 판정 시 downgrade_reason(심각도 하향 근거)을 해당 엔트리에 필수 기록 — report-gate 차단 필드"
      - "equivalence_review로 동일 취약점 MERGE/SPLIT/KEEP 판단 완료"
      - "대표 Finding의 affected_instances에 VA/Verifier/Pentest가 확인한 영향 대상 목록 병합"
      - "UNCLASSIFIED 후보 0건 확인 — 1건 이상이면 보고서 발행 금지"
      - "PENDING_PENTEST 후보가 pentest plan에 1:1 라우팅되었는지 확인"
      - "00_baseline_snapshot.yaml 생성 확인 (full audit인 경우)"
    storage:
      - "06c_convergence_decisions.yaml (Lead 작성 판단, 자동 선택되는 classification 이름과 분리)"
      - "06c_lead_convergence.yaml"
      - "06c_convergence_classification.yaml"
    # ── Convergence 능동 게이트 (설계 A) ──────────────────────────────
    # Convergence 산출물 저장 직후, CISO 발행 전에 오케스트레이터가 게이트 CLI를 능동
    # 실행하고 exit code로 분기한다. PreToolUse 훅이 안 도는 /ch015:run 서브에이전트
    # 경로에서도 결정론적 검증을 보장한다(1차 방어선). 훅 활성화 시 보조 이중화.
    # AGENT_ENGAGEMENT_DIR prefix는 각 게이트 node 프로세스 자신이 직접 읽으므로 유효
    # (자식 프로세스 env — Bash export의 PreToolUse 무효 이슈와 무관).
    active_convergence_gate: |
      산출물 저장 직후 아래 게이트를 순서대로 실행한다. fanout integrity는
      Agent 과생성/예약 누락을 막는 발행 차단 조건이다:

      (0) Agent fanout 무결성:
          Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js reconcile \
            --check-current-source true`)
          - exit 2 → 허용 초과 Agent, 예약 없는 산출물, commit 누락, stale manifest 해소 전
            CISO에 전달하거나 보고서를 발행하지 않는다.
          - exit 0 → 통과.
      (a) classification 무결성:
          Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node lib/ch015/candidate-ledger.js \
            validate --ledger {engagement_dir}/06c_convergence_classification.yaml`)
          - exit 2 (errors) → 분류 보완(UNCLASSIFIED/필수필드 누락 해소) 후 재시도.
          - exit 0 (warnings 포함) → 통과.
      (b) score formula 정합:
          Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node lib/ch015/scoring.js \
            --ledger {raw_findings_ledger}.yaml --reported {computed_score}`)
          - exit 2 (SCORE_FORMULA_MISMATCH) → 점수 재산출 후 재시도.
      (c) evidence 환각 검증:
          Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node lib/ch015/evidence.js \
            verify --ledger {raw_findings_ledger}.yaml --target {source_root}`)
          - exit 2 (EVIDENCE_HALLUCINATION_EXCEEDED) → 환각 Finding 강등 후 재시도.
      (d) 종합 report-gate (CISO 발행 0단계와 동일 게이트 — 사전 통과 확인):
          원장 기반 report-compose/report-save로 저장한 publication-draft.md를 사용하고:
          Bash(`node {CH015_ROOT}/scripts/install/native-agent.cjs gate report \
            --engagement-dir {engagement_dir} --report {engagement_dir}/publication-draft.md`)
          실제 발행은 `native-agent.cjs publish publication-draft.md security-report.md publication-findings-index.yaml`로 재검사 후 수행.
          Claude는 helper 직후 본인의 --identity claude:<ID>를 전달한다.
          과거 --ledger 단독 CLI는 ledger 진단이며 종합 발행 승인으로 사용하지 않는다.
          - exit 2 → stderr blocker(분류/equivalence/중복클러스터(UNFOLDED_ROOT_CAUSE_GROUP)/
            route coverage/score/evidence follow-up)별로 영향받은 판단·입력을 보완한 후 (a)부터 재실행.
            입력 변화 없이 같은 게이트를 반복하지 않는다. 통과(exit 0) 전에는 CISO에 전달하지 않는다.
            ※ UNFOLDED_ROOT_CAUSE_GROUP: 같은 root/remediation 클러스터에 score_included 2건↑가
              MERGE(FOLDED_INTO)도 SPLIT/KEEP 선언도 없이 남음 → MERGE하거나 equivalence_review에
              SPLIT/KEEP+사유를 선언해 해소한다.
          - exit 1 → 사용오류(경로 인자) 점검 후 재실행.
    output: "CISO에 전달 (위 active_convergence_gate 전부 exit 0 통과 후에만)"

```
