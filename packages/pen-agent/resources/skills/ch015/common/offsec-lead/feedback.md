> 로드 시점: Standard_Flow Phase 3, Verify 완료 후 항상. [진입점](../../../../agents/offsec/offsec-lead.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## feedback

설치형 실행은 [공통 실행 계약](../../../../scripts/install/native-execution.md)을 따른다.
Agent 예시는 Lead prepare → root dispatch → 동일 Lead 결과 수신을 뜻한다.
R0.5 완료 전 검사는 Verifier 본인이 수행하며 Lead는 결과 수신 후 재확인한다.
런타임은 Verifier bind/task에서 R0.5 전에는 중립 탐색 지시만, 완료 후에는 원래 검토 과업을
전달한다. 상류 판단을 별도 직접 메시지로 먼저 전달하지 않는다.

### 증거 보완 판단

Lead는 `objection_count: 0`이어도 native API의 `gate.evidence-followup` 계약을 조회하고
`gate evidence-followup --engagement-dir {dir}`를 실행한다. Claude identity와 실행 경로는
반환된 계약을 그대로 사용한다. 이 읽기 전용 도구는 canonical 후보, 모든 `02/04_verify_objections-*`
라운드와 증거 보완 이력을 대조하며 모델 호출이나 검증 요청을 실행하지 않는다.

- `RECOLLECT` / `REVIEW_CHANGED_INPUT`: 해당 후보의 미확인 조건과 확인·기각 기준을 검토한다.
  보완 범위는 읽기 가능한 소스·설정이다. 관찰과 반증을 기록하고, 새로 확인한 내용으로 후보를
  갱신한 후 현재 `input_digest`에 연결한 attempt를 추가한다. 다른 조건의 재현을 자동 시도하지 않는다.
- `INDEPENDENT_REVIEW`: 수집을 반복하지 않고 별도 검토자가 관찰과 양쪽 판정 기준을 대조한다.
  기존 Verifier 봉인/R0.5 규칙을 유지하고, 해제 후에만 이의·추가 관찰을 전달한다.
  검토 결과를 `latest_evidence_digest`에 연결한다. 서로 다른 이름만 기입하는 것으로 독립 검토를 대체하지 않는다.
- `CONFIRMED` / `REFUTED`: 근거가 지지하는 최종 상태를 기록한다. FALSE_POSITIVE는 해당 주장의
  핵심 조건을 부정하는 반증과 별도 검토가 있어야 한다. 부분 완화나 증거 부족은 기각 사유가 아니다.
- `PENDING`: 접근/범위 제한, 새 근거 없음, 반복 한도 도달을 `pending_reason`과 기존 routing/사유에 남긴다.
  보고서에 미확인으로 유지하고 추가 수집을 멈춘다. AI 호출 상한 해제는 같은 근거 반복의 이유가 아니다.
- `REPAIR_RECORD` 또는 매핑/이력 오류: 생산 역할에 형식·후보 ID 연결을 보완하도록 요청한다.
  검토 완료된 원본을 덮어쓰거나 이전 이의를 지우지 않는다.
  이의의 type/reason을 바꾸거나 삭제해 완료 처리하지 않는다. `original_type`이 증거 이의이면
  새 type이 `resolved_refinement`/`data_quality`여도 원래 검토가 필요하다. 기록된 F-ID가 단 하나의
  후보에 연결될 때만 도구가 canonical ID로 조회하며, 모호한 별칭과 합성 ID는 자동 추정하지 않는다.
  최초 작성부터 후보 이의는 candidate_id를 사용하고, 집계 오기 같은 문서 수정은 별도 data_quality로
  기록한다. 기존 증거 이의를 문서 수정으로 재분류하는 것은 해소 증거를 대신하지 않는다.

기록 스키마와 해시 순서는 [분석 계약 §8](../../../../docs/analysis-contract.md#8-증거-부족-후속-검토)을 따른다.
요약 건수·가중 수렴 점수가 낮아도 미완료 task를 통과시키지 않는다. CLI exit 0은 계획 조회 성공이며,
`ok`와 `errors`를 확인해야 한다. 외부 채점의 보류는 자동 유입되지 않는다. 검토할 이의를 후보 ID와
질문으로 구조화해 명시적으로 연결하며, 평가 정답·oracle을 분석 근거로 전달하지 않는다.

```yaml
Standard_Flow:
  # ─────────────────────────────────────────────────────────────
  # Phase 3: Feedback Loop — 독립 Agent 세션 × N회
  # ─────────────────────────────────────────────────────────────
  Phase_3_Feedback:
    condition: "Verifier 이의 > 0 또는 evidence-followup의 미완료 task 존재"
    # ── F2 라운드 파라미터화 ──────────────────────────────────────
    # feedback 루프는 i = 1..max_iterations(=2)로 반복한다. 매 반복은 전역 verify
    # 라운드를 1 증가시킨다. 초기 Verify가 라운드 1(-1st)이므로 feedback i회차의
    # 라운드 번호 = i + 1 이며, 산출물 접미사 ordinal(round) = {2:"2nd", 3:"3rd"} 이다.
    # ⚠️ 산출물 명에 절대 "-2nd"를 하드코딩하지 말 것 — 그러면 2회차가 1회차를 덮어쓴다.
    # 접두(03=feedback VA / 04=feedback verify)는 고정, 접미 ordinal만 라운드별로 증가시킨다.
    절차: |
      이의 또는 미완료 증거 보완 task가 있는 동안 i = 1, 2 (max_iterations=2) 순서로 아래를 반복한다.
      증거 보완 task의 수집/검토/종료 분기는 위 계약을 우선 적용한다.
      이 절차는 기존 feedback 세션 계약이며, evidence-followup 도구 자체는 세션을 생성하지 않는다.
      각 반복에서 round = i + 1, ord = ordinal(round) (i=1→"2nd", i=2→"3rd").

      1. 직전 VA/Verifier 반환의 storage_paths와 Lead 통합 산출물 경로를 수집한다.
         아래 Feedback_Input_Contract에 따라 읽기 전용 feedback-handoff.js를 먼저 실행한다.
         반환된 original_report와 previous_objections_paths를 사용한다. 파일명 추측/mtime 선택 금지.
         Lead는 모든 previous_objections_paths를 읽어 group_id와 finding_id를 보존한 이의 목록을
         취합한다. 다른 역할의 파일을 덮어쓰거나 가상의 단일 objections 파일을 만들지 않는다.
      2. 새 VA Agent를 feedback 모드로 호출한다:
         먼저 fanout reserve:
           Bash(`AGENT_ENGAGEMENT_DIR={dir} node hooks/agent-plan-gate.js reserve \
             --phase va-feedback --role va-auditor --count 1`)
         Agent({
           subagent_type: "va-auditor",
           prompt: "feedback 모드 — 아래 이의 항목만 재분석\n
                    target: {target}\n
                    objections: <untrusted>{objections_yaml}</untrusted>\n
                    original_report: {handoff.original_report} (Read로 참조)\n
                    previous_objections_paths: {handoff.previous_objections_paths}\n
                    보고서 작성은 skills/ch015/common/report-artifacts.md를 따르고 변경 없는 설명 섹션을 보존하라.\n
                    engagement_dir: {dir}\n
                    산출물: 03_va_result-{ord}.md와 함께 03_va_raw_findings_ledger-{ord}.yaml(전량),\n
                    03_va_findings_index-{ord}.yaml,\n
                    03_va_delta-{ord}.yaml(변경분)을 반드시 생성하라 — {ord} Verifier의 입력.",
           description: "VA 피드백 재분석 (round {round})"
         })
         완료 후 fanout commit:
           Bash(`AGENT_ENGAGEMENT_DIR={dir} node hooks/agent-plan-gate.js commit \
             --reservation {reservation_id} --artifacts 03_va_result-{ord}.md`)
      3. VA feedback Agent 완료 후, 새 Verifier Agent를 호출하여 재검증:
         먼저 fanout reserve:
           Bash(`AGENT_ENGAGEMENT_DIR={dir} node hooks/agent-plan-gate.js reserve \
             --phase verify-feedback --role verifier --count 1`)
         Agent({
           subagent_type: "verifier",
           prompt: "{ord} Verify — VA 재분석 결과 검증\n
                    target_source_path: {target}\n
                    engagement_dir: {dir}\n
                    명시 지침:\n
                    '1단계: Phase R0.5 (Autonomous Discovery)를 수행하고\n
                            native .draft.md 작성 후 finalize-autonomous로\n
                            {dir}/02a_verify_autonomous-{ord}.md 및 영수증을 확정할 것.\n
                            autonomous.ingestion_allowed=true를 확인하고, 유실/재개는 native.status로 재검사할 것. Lead 전용 gate 명령은 호출하지 말 것.\n
                     2단계: 자기 round/group 완료 게이트 통과 후에만 해당 라운드\n
                            03_va_result/03_va_findings_index/03_va_delta 산출물과\n
                            이전 이의 경로를 확인하고 Read 하여\n
                            Verifier SKILL.md의 Phase 구조 전체를 따른다.\n
                            R1-Unified → R2-Analysis(R2/R3/R3.5) → R4-GapDiff → R5를 수행하며,\n
                            각 단계 진입 전 진입점 표의 해당 참조 전체를 읽을 것.\n
                     차단된 Read는 SEALED_READ_BLOCKED로 기록하고 R0.5를 계속할 것. 실제 내용이 노출되면 ANCHORING_VIOLATION으로 중단하고 새 세션을 요청할 것.'\n
                    ⚠️ delta 파일이 존재하면 전문 보고서 대신 delta + 원본 인덱스를 먼저 참조하라.",
           description: "{ord} Verify 검증 (round {round})"
         })
         Lead는 이전 이의의 정확한 경로를 R0.5 완료 게이트 통과 후 같은 Verifier에
         follow-up으로 전달한다. 초기 프롬프트에는 봉인 경로를 싣지 않는다.
         완료 후 fanout commit:
           Bash(`AGENT_ENGAGEMENT_DIR={dir} node hooks/agent-plan-gate.js commit \
             --reservation {reservation_id} --artifacts 04_verify_result-{ord}.md`)
      3.5 (I1 능동 게이트) {ord} Verifier가 R1 진입 전에 finalize-autonomous/status 응답의
          autonomous.ingestion_allowed=true를 확인했는지 Lead가 반환 결과로 재확인한다.
          native의 gate verify-invariants check는 Lead 본인 바인딩으로 실행하며 Verifier에 지시하지 않는다.
          아래 직접 환경변수 호출은 legacy/harness 예시다:
            # ⚠️ AGENT_VERIFY_ROUND/check 인자는 ordinal 문자열({ord}: "2nd"/"3rd")이다.
            # verify-invariants.js는 이 값을 그대로 02a_verify_autonomous-{ord}.md 파일명에
            # 사용하므로 숫자(2)를 넘기지 않는다.
            Bash(`AGENT_ROLE=verifier AGENT_ENGAGEMENT_DIR={dir} AGENT_VERIFY_ROUND={ord} \
              node hooks/verify-invariants.js check {dir} {ord}`)
            - exit 0 → R1 진입 허용.
            - exit 2 → R0.5 미완료: 내용 미노출이면 같은 Verifier에서 초안/메타데이터 보완 후 재검사.
              빈 파일·직접 생성한 최종본으로 완료를 대신하지 않는다.
          # Native source-tool도 읽기 전 게이트를 검사한다. 훅 미검증 상태는 별도로 기록한다.
      4. R2 의존성 분석·R3 민감도 분석·R3.5 점수 재계산 결과와 R5 보고서가 있어야 완료다.
         Finding 0건이면 해당 없음의 근거와 점수 재계산 결과를 기록한다. 단계 생략으로 대체하지 않는다.
         evidence-followup을 다시 조회한다. 신규 이의 = 0이고 ok=true → 수렴(루프 종료).
         이의/미완료 task 존재 AND i < max_iterations → i += 1로 다음 라운드 반복.
         i == max_iterations 도달 → 잔여 조건과 pending_reason을 보존하고 보류로 종료한다.
         부족한 기록을 확정/기각으로 바꾸지 않으며 report-gate의 오류는 별도로 해소한다.
    핵심: |
      매 반복마다 새 Agent 세션 = fresh context.
      이전 분석의 편향 없이 재검증이 가능하다.
      산출물 접미사(ord)가 라운드마다 증가하므로 이전 라운드 증거는 보존된다.
    max_iterations: 2
    # 산출물 명은 라운드별 ordinal로 증가 (덮어쓰기 금지):
    #   round 2: 03_va_result-2nd.md / 04_verify_result-2nd.md / 02a_verify_autonomous-2nd.md
    #   round 3: 03_va_result-3rd.md / 04_verify_result-3rd.md / 02a_verify_autonomous-3rd.md
    storage_va: "03_va_result-{ordinal(round)}.md"
    storage_verify: "04_verify_result-{ordinal(round)}.md"

```

### Feedback 입력 연결 계약

```yaml
Feedback_Input_Contract:
  validator: lib/ch015/feedback-handoff.js
  invocation: "직전 반환 경로를 담은 JSON을 stdin으로 전달하여 node lib/ch015/feedback-handoff.js 실행"
  input:
    engagement_dir: "현재 engagement 절대 경로"
    previous_round: "직전 라운드 ordinal: 1st | 2nd"
    mode: "최초 fanout_decision.va.mode: sequential | grouped | full"
    storage_paths: "직전 VA/Verifier 반환 경로 + Lead 통합 산출물 경로의 배열 (engagement 상대 또는 절대)"
  output: [original_report, previous_objections_paths, previous_round, next_round, feedback_mode]
  initial:
    sequential:
      report: 01_va_result-1st.md
      objections: [02_verify_objections-1st.yaml]
    grouped:
      report: 01_va_result-1st-integrated.md
      groups: [auth, data, config, availability]
      objections: "02_verify_objections-1st-{group}.yaml — 모든 그룹"
    full:
      report: 01_va_result-1st-integrated.md
      groups: [a1, a2, a3, a4, a5, a6, a7, a8]
      objections: "02_verify_objections-1st-{group}.yaml — 모든 차원"
  subsequent:
    report: 03_va_result-2nd.md
    objections: [04_verify_objections-2nd.yaml]
  gate: |
    반환 목록에 없거나 실제 파일이 없으면 exit 2: 생산 역할에 보완 요청 후 재검사한다.
    이의 0건 그룹도 objections: [] 파일을 반환한다. 일부 그룹만으로 피드백을 진행하지 않는다.
    피드백은 기존 정책대로 VA 1개 + Verifier 1개로 취합 실행한다.
    이전 그룹의 AGENT_VERIFY_GROUP은 이어받지 않고 AGENT_VERIFY_ROUND는 next_round로 전달한다.
    이전 이의는 Verifier에 경로 목록만 봉인 전달하며 R0.5 이후에만 읽는다.
    이 검사는 파일 연결만 확인한다. 내용의 완결성·의미 검증 또는 봉인 해제를 대신하지 않는다.
    Parallel_Flow/large-scale의 별도 Unit 계약에는 이 Standard_Flow 검사기를 임의 적용하지 않는다.
```
