> 로드 시점: Phase 5 분류 전, folding/동등성/이의 해소 판정. [진입점](../../../../agents/offsec/offsec-lead.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## 수렴 조건

> Finding ID 통합 규칙: `knowledge-base/conventions/finding-id-naming.md` 참조
> Convergence 시점에 단일 numbering pool로 재할당 가능 (V- → F-, F-S → F- 승격 등)


```yaml
Convergence:
  criteria:
    - "2차 Verify에서 신규 이의 = 0건"
    - "또는 2차 Verify에서 이의가 있으나 VA가 합리적 반박 제시"
    - "또는 최대 반복 횟수(2회) 도달"

  on_convergence:
    action: "최종 Finding 목록 확정"
    merge: "VA 원본 + Verify 조정 사항 + Pentest/Red Team 검증 결과 통합"

    severity_adjudication: |
      최종 분류와 심각도의 근거 판단은 Lead의 책임이다. 원본 후보와 검증 의견을 읽고
      소스·버전별 기본값·반증을 대조한다. Verifier의 이의 0건이나 게이트 통과가
      주장 내용의 정확성을 보장하지는 않는다. 기존 근거로 해소할 수 있는 차이는 Lead가
      판단하며, 점수가 다르다는 이유만으로 재검증이나 CISO 판정을 요청하지 않는다.

      1. 각 관점의 candidate_id, 출처/차원, 원래 severity, 공격 전제(인증·권한·배포 조건),
         신뢰 경계, 영향 자산과 범위, 근거 위치, 미확인 조건을 비교한다.
         원본 평가와 근거는 보존하고 최종 판단은 Lead 소유 수렴 산출물에 기록한다.
      2. 관점 차이와 사실 충돌을 구분한다.
         - AUTH와 CONFIG처럼 전제·영향 범위가 다르면 초기 심각도가 달라도 타당할 수 있다.
           차이 자체를 FALSE_POSITIVE, DOWNGRADED, DISPUTED 사유로 삼지 않는다.
         - 동일 조건에 대한 소스 동작·의존성 기본값 주장이 모순되면 근거로 해소한다.
           사실 오류를 관점 차이로 유지하거나 양쪽 주장을 평균내지 않는다.
         - 서로 독립적인 통제 실패·조치 단위라면 SPLIT/KEEP한다. 같은 취약점의 여러
           영향 시나리오라면 MERGE 대표의 설명과 affected_instances에 함께 보존한다.
      3. 확인된 현재 조건·실효 방어·잔여 영향과 기존 심각도 기준으로 final_severity를 정한다.
         최고 점수 자동 선택, 평균, 다수결, 특정 그룹/Verifier 우선은 금지한다.
         더 큰 영향이 확인됐다면 그 근거로 높은 심각도를 선택할 수 있다. 추가 전제나
         미확인 체인의 영향을 이미 성립한 것처럼 합산하지 않는다. 대표 candidate_id의
         선택과 final_severity 결정은 별개이며, 대표의 원래 severity를 그대로 복사하지 않는다.
      4. 관점별 비교와 채택/기각 사유를 equivalence_review.groups[].rationale에 기록하고,
         최종 엔트리의 final_severity, reason, evidence_basis와 일치시킨다. 단독 후보나
         VA/Verifier 간 심각도 조정도 해당 엔트리의 reason/evidence_basis에 남긴다.
         원래 평가, 차이의 전제, 확인 근거, 최종 선택 이유를 추적할 수 있어야 한다.
         실제 하향 판정에는 downgrade_reason을 기록한다.
      5. 사실 확인이 더 필요하면 기존 증거 보완 절차로 넘긴다. 핵심 조건이 미확인이면
         PENDING 상태와 후속 작업을 보존한다. 동일 전제에 대한 실질적 미합의가 남으면
         DISPUTED와 양측 근거를 기록하고 기존 CISO 에스컬레이션 절차를 따른다.
         Lead의 기술적 수렴 판단과 CISO의 최종 위험 수용 결정은 구분한다.

    folding_rules: |
      ⚠️ 분류 전에 반드시 중복/흡수 판정을 먼저 수행한다.
      중복/흡수 후보에 대해 equivalence_review에서 MERGE/SPLIT/KEEP 판단 없이
      candidate_classification으로 넘어가는 것은 금지.
      단독 후보 또는 SPLIT/KEEP 후보에 FOLDED_INTO를 강제하지 않는다.

      Step 0 — 기계적 클러스터 시드 (GAP-1 recall 보강):
        ⚠️ 선행: 클러스터러는 --ledger 파일의 후보만 본다. VA 후보만 담긴 raw ledger로 돌리면
        검증 자율발견(V-, 02b_verify_gap-*)·pentest 후보가 누락된다(B2). 따라서 cluster 실행 전,
        VA 통합 ledger에 (1) 모든 그룹의 02b_verify_gap-*의 V- 후보, (2) Pentest/RedTeam 신규 후보를
        합류시킨 "통합 후보집합"을 먼저 만든다(06c_convergence_candidates.yaml).
        그런 다음 통합 후보집합 전체에 대해 기계적 중복 클러스터를 생성한다:
          Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node lib/ch015/candidate-ledger.js \
            cluster --ledger {engagement_dir}/06c_convergence_candidates.yaml`)
        # (단일/소규모로 V-·pentest가 없으면 통합 후보집합 = raw ledger와 동일해도 무방.)
        출력(JSON) clusters[]는 confidence로 2계층이다:
          - confidence:high  — 동일 root_cause_location/remediation_key 문자열 공유.
          - confidence:review — 같은 영향 대상(route/function/asset/flow)을 공유하나 root_cause
                                문자열은 다른 후보. cross-agent가 같은 결함을 다른 file:line으로
                                보고한 differing-string 중복을 표면화한 것(우선 검토 대상).
        ⚠️ 이 출력은 "제안"일 뿐 자동 판정이 아니다(final_status 미변경). high/review 모두
        Step 1의 MERGE 후보 입력으로 삼아 맥락 판정한다. review는 같은 대상에 별개 취약점이
        공존할 수 있으니 SPLIT/KEEP 가능성도 함께 검토한다.
        ⚠️ 문자열도 대상도 공유하지 않는 중복은 기계가 못 잡으므로, 제안에 없더라도 Step 1에서
        맥락 기준으로 추가 탐색해야 한다.

      Step 1 — 동일 취약점 후보 그룹핑:
        Step 0 클러스터 제안 + 제안에 없는 후보까지 "같은 취약점일 가능성이 있는가"라는
        맥락 기준으로 후보 그룹화한다.
        문자열 key만으로 MERGE를 자동 확정하지 않는다(제안은 입력, 판정은 맥락).
        아래 기준에 해당하면 MERGE 후보로 올리되, 최종은 equivalence_review에서
        MERGE/SPLIT/KEEP으로 판정한다.
        a) 동일 file:line을 evidence.locations에 공유
        b) 동일 remediation으로 해결 (같은 코드 수정 1건으로 두 후보 모두 해소)
        c) 한 후보의 취약점이 다른 후보의 부분집합 (A를 고치면 B도 자동 해결)
        d) 같은 보안 통제 실패 + 같은 trust boundary + 같은 exploit precondition을 함께 공유

        금지:
        - 같은 CWE/pattern만으로 MERGE 확정 금지
        - 같은 보안 통제 하나만 공유한다는 이유로 MERGE 확정 금지
        - root cause/remediation/precondition이 다르면 SPLIT 또는 KEEP으로 남긴다

      Step 2 — 관점별 심각도 판단과 대표 선정:
        severity_adjudication으로 관점별 전제·영향을 비교하고 final_severity를 결정한다.
        MERGE로 확정된 그룹의 공통 통제 실패와 확인된 영향 범위를 가장 명확히 설명하고
        추적 가능한 근거를 가진 후보를 대표로 선정한다. 원래 severity의 크기는 선정 기준이 아니다.
        대표의 description에 흡수된 후보들의 관점(차원)과 서로 다른 영향 시나리오를 병기한다.

      Step 3 — MERGE 그룹의 나머지 FOLDED_INTO:
        MERGE로 확정된 그룹에서 대표가 아닌 후보 → final_status: FOLDED_INTO
        folded_into: 대표의 candidate_id
        reason: "Same vulnerability: {공유 root cause/remediation/control boundary 요약}"

      Step 4 — affected_instances 병합:
        MERGE 대표 Finding에는 그룹 내 모든 후보와 Pentest scenario의 영향을 받는 대상을
        affected_instances[]로 병합한다.
        같은 취약점의 route/function/file/asset/flow는 새 Finding이 아니라
        대표 Finding의 instance로 기록한다.

      Step 5 — equivalence_review 기록:
        MERGE/SPLIT/KEEP 판단을 templates/convergence-classification.template.yaml의
        equivalence_review에 기록한다.
        MERGE 그룹에 score_included=true 후보가 2건 이상 남으면 report-gate 실패 사유이며
        CISO 반려 대상이다.
        SPLIT 그룹은 split_reason/rationale을, KEEP 그룹은 keep_reason/rationale을 필수로 기록한다
        (별개 취약점 판정 근거). 사유 없는 SPLIT/KEEP은 report-gate가 *_REASON_MISSING으로 차단하며,
        해당 그룹은 중복 backstop의 override로 인정되지 않는다(UNFOLDED_ROOT_CAUSE_GROUP 발화).
        그룹의 rationale에는 severity_adjudication의 관점별 평가와 최종 판단 근거도 포함한다.
        게이트의 필드/해시 검사는 이 판단의 의미적 타당성을 대신하지 않는다.

      예시:
        CAND-014 (AUTH-04, /metrics no auth, LOW)  ─┐
        CAND-031 (LEAK-05, /metrics info leak, MED) ─┼→ 대표: CAND-031 (공통 결함·영향 근거가 명확)
        CAND-052 (APISEC-02, /metrics exposure, MED)─┤   CAND-014 → FOLDED_INTO CAND-031
        CAND-068 (CONFIG-04, /metrics config, MED)  ─┘   CAND-052 → FOLDED_INTO CAND-031
                                                          CAND-068 → FOLDED_INTO CAND-031
        같은 결함이라는 동등성 판단이 선행된 예다. 대표의 final_severity는 확인된 노출 정보,
        접근 조건, 영향 범위를 검토해 별도로 정하고 LOW/MED 차이를 설명한다.

    design_decision_filter: |
      코드 주석에 의도가 문서화된 설계 결정은 취약점이 아니다.
      다음 조건을 모두 만족하면 BACKLOG (INFO severity)로 재분류:
      a) 해당 코드 블록에 설계 의도를 설명하는 주석이 존재
      b) 보상 통제(compensating control)가 문서화되어 있거나 코드에서 확인됨
      c) 보상 통제가 해당 위협을 실질적으로 무효화함
      주석 없는 암묵적 설계 결정은 이 규칙 적용 불가.

    candidate_classification: |
      Raw Findings Ledger의 모든 candidate에 최종 상태를 부여한다.
      ⚠️ folding_rules와 design_decision_filter를 먼저 적용한 후 분류한다.
      허용 상태:
      CONFIRMED / DOWNGRADED / FOLDED_INTO / BACKLOG / PENDING_PENTEST /
      PENDING_EXTERNAL / EXCLUDED / FALSE_POSITIVE / OUT_OF_SCOPE / DISPUTED

      게이트:
      - UNCLASSIFIED candidate가 1건이라도 있으면 최종 보고서 발행 금지
      - FOLDED_INTO는 folded_into finding_id 필수
      - DOWNGRADED는 downgrade_reason 필수
      - DISPUTED는 dispute_reason 필수 (해소 시 ciso_decision write-back 확인)
      - PENDING_EXTERNAL은 required_access/external_system 필수
      - PENDING_PENTEST는 pentest_plan scenario 필수 (routing.pentest_plan_id ↔ scenario_id 연결)
      - FALSE_POSITIVE는 counter-evidence 필수
      산출물: templates/convergence-classification.template.yaml
    severity_adjust: |
      Pentest Route_F / Red Team Phase 4.6에서 재분류된 보상 제어 반영:
      - Unverifiable → Effective_Complete: 현재 경로 차단은 Advisory/BACKLOG, 별도 우회는 잔여 영향 평가
      - Unverifiable → Effective_Narrow: 보호되지 않는 경로·전제·잔여 영향으로 평가
      - Unverifiable → Partial/Ineffective: 현재 경로에 확인된 효과만 반영; 핵심 미확인은 Pending
      - Unverifiable → Unverifiable_External: PENDING_EXTERNAL과 다음 작업 보존, 확정 건수 제외
    score: |
      검증 결과 반영 후 Security Score 재산출.
      점수는 score_included=true인 CONFIRMED/DOWNGRADED 최종 Finding만 반영한다.
      BACKLOG/PENDING_PENTEST/PENDING_EXTERNAL/FOLDED_INTO/EXCLUDED/FALSE_POSITIVE/OUT_OF_SCOPE는 점수에서 제외하되
      security-backlog.template.md에 보존한다.

  on_max_iterations:
    action: "미합의 항목을 '미합의(Disputed)' 상태로 보고 — ledger/classification 해당 엔트리에 dispute_reason(양측 주장 요약) 필수 기록"
    escalate: "CISO에게 미합의 사항 에스컬레이션"
    write_back_확인: "CISO 해소 후 해당 엔트리에 ciso_decision {method, final_severity, rationale}이 write-back되었는지 확인 — 없으면 report-gate가 발행을 차단"

  ⚠️_objection_resolution_tracking: |
    수렴 여부와 별개로, 1차 → 2차 Verify 라운드 간 이의 해소 이행률을 추적한다.
    "수렴/미합의" 이분이 아닌 "5건 중 3건 해소, 2건 미합의"처럼 부분 합의 시각화.

    구조 (06c_lead_convergence.yaml에 기록):
      objection_resolution:
        round_1:
          original: N            # 1차 Verify 이의 총 건수
          va_addressed: K        # VA가 feedback 모드에서 처리한 건수
        round_2:
          accepted: A            # 2차 Verify가 VA 처리를 수용 → 해소
          re_objected: R         # 2차 Verify가 재이의 → 미해소
          new_objections: N2     # 2차 Verify에서 새로 발견한 이의
        summary:
          resolved: "K - R"      # 최종 해소된 건수
          unresolved: "R + N2"   # 최종 미합의 건수 (Disputed)
          resolution_rate: "(K-R) / N (백분율)"
        disputed_findings:
          - finding_id: "F-XXX"
            reason: "VA-Verifier 합의 실패 사유"
            ciso_action: "pentest_route_f | reanalysis | conservative_default | time_bounded_accept"
            (참조: agents/ciso.md L75-110)

    최종_보고서_표시:
      위치: "VA 보고서 또는 Verify 보고서의 Convergence 섹션"
      형식: |
        ## Verify Convergence
        - 1차 이의: N건
        - 2차 라운드 해소: K-R건 (해소율 X%)
        - 미합의 (Disputed): R+N2건 → CISO 에스컬레이션
        - 미합의 항목별 처리 방법: [표]

  on_partial_convergence: |
    resolution_rate ≥ 80% AND unresolved 건이 모두 LOW/MEDIUM이면
    "부분_수렴(Partial_Convergence)"으로 진행 가능 (Disputed 항목만 별도 처리).
    resolution_rate < 80% OR CRITICAL/HIGH 미합의 존재 시
    on_max_iterations 절차 (CISO 에스컬레이션) 강제.
```
