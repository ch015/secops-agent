> 로드 시점: R4, 자율 결과와 상류 결과 교차 분석. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase R4: Gap Diff — Autonomous × VA × Raw Ledger 교차 분석

이 단계의 목적은 Phase R0.5에서 Verifier가 **독립적으로 발견한 Finding 목록
(02a_verify_autonomous-<round>.md)**, VA 최종 보고서, Raw Candidate Ledger를
구조적으로 비교하여 어느 후보가 확인/보류/누락/삭제되었는지 대칭 기록하는 것이다.

### 설계 변경 이력 (2026-04-17)

기존 "Anti-Anchoring Protocol"은 Verifier가 VA 보고서를 먼저 읽은 후
"VA 프레임 밖"을 의식적으로 탐색하라고 요청했으나, 인지적으로 이는 여전히
VA 프레임에 앵커링된 상태였다. 이를 **Phase 순서 강제**로 대체:
Verifier는 R0.5에서 먼저 자율 탐색을 완료한 뒤에만 VA 보고서를 열람한다
(Invariant I2). R4는 이제 순수한 diff/reconcile 단계다.

```yaml
R4_Methodology:

  0_Load_Inputs:
    autonomous_set: "engagement_dir/02a_verify_autonomous-<round>.md (V-xxx)"
    va_set:         "VA 보고서의 Finding 목록 (F-xxx)"
    raw_ledger:     "engagement_dir/0N_va_raw_findings_ledger-<round>.yaml (CAND-xxx)"
    findings_index: "engagement_dir/0N_va_findings_index-<round>.yaml"
    # 라운드별 접두 규칙(va-auditor.md storage 기준): 1차=01_..-1st, feedback 라운드=03_..-<ordinal>(2nd, 3rd …)
    #   접두(01/03)는 고정, 접미 ordinal만 라운드별로 증가 — "-2nd" 하드코딩 시 2회차가 1회차를 덮어쓴다(F2).
    va_negative:    "VA 보고서의 Negative Findings 섹션"

  1_Match_By_Location:
    action: |
      (파일경로, 라인 범위 ±30, dimension) 튜플로 클러스터링하여
      Autonomous Finding과 VA Finding의 매칭 후보를 생성한다.
    output:
      - Matched: "V-xxx ↔ F-xxx (동일 대상)"
      - VA_Only: "Autonomous에서 미발견된 VA Finding"
      - Autonomous_Only: "VA에서 미발견된 Verifier Finding (← 누락 후보)"
      - Ledger_Only: "Raw ledger에는 있으나 VA 최종 보고서에 없는 후보"

  1_5_Duplicate_Overcount_Audit:
    action: |
      VA report, findings_index, raw_ledger를 맥락 기준으로 비교한다.
      문자열 key에 의존하지 않고 같은 취약점이 여러 CONFIRMED/DOWNGRADED Finding으로
      점수에 중복 반영되었는지 감사한다.
    checks:
      - "같은 보안 통제 실패인가"
      - "같은 remediation 단위 또는 같은 root cause인데 별도 Finding으로 발행되었는가"
      - "같은 exploit precondition, trust boundary, affected asset을 공유하는가"
      - "Pentest/Verifier가 새로 확인한 route/function/file이 새 Finding이 아니라 affected_instances로 들어가야 하는지"
    output:
      duplicate_groups:
        - group_id: "DG-001"
          decision_recommendation: "MERGE | SPLIT | KEEP"
          primary_candidate: "대표 후보 제안"
          fold_candidates: ["F-xxx 또는 CAND-xxx"]
          affected_instances: ["route/function/file/asset/flow 목록"]
          recommendation: "대표 1건 유지, 나머지는 FOLDED_INTO로 convergence 반영"

  2_Reconcile:
    VA_Only:
      action: "Verifier가 왜 놓쳤는지 회고 — 다음 라운드 개선 데이터"
      label: "verifier_gap"
    Autonomous_Only:
      action: |
        Verifier가 독립 발견했으나 VA가 놓친 항목.
        → Phase R1.2 taint re-trace 대상으로 승격.
        → taint_trace 결과가 Verified/Mitigated/Unreachable 중 어느 것인지에 따라
           최종 Finding (02b_verify_gap-<round>.md 에 기록) 또는 FP 라벨.
      label: "va_missing"
    Ledger_Only:
      action: |
        VA가 raw 후보로 식별했으나 final report에서 제외한 항목.
        삭제가 아니라 상태 분류가 있어야 한다.
        final_status가 BACKLOG/PENDING/FOLDED/EXCLUDED/FALSE_POSITIVE/OUT_OF_SCOPE 중 하나인지 확인하고,
        MEDIUM 이상 또는 인증/인가/결제/배포/시크릿 관련 후보면 omission audit에 기록한다.
      label: "final_omission_candidate"
    Matched:
      action: "증거·심각도·taint_trace 3요소 크로스체크"
      label: "both"

  2_5_Verify_Queue_From_Ledger:
    action: |
      Raw ledger에서 아래 조건에 해당하는 후보를 검증 큐에 강제 포함한다.
      이 큐는 CRITICAL/HIGH만 검증하는 기존 편향을 보완한다.
    must_include:
      - "모든 CRITICAL/HIGH 후보"
      - "final report에서 빠지는 모든 MEDIUM 후보"
      - "인증/인가/결제/배포/시크릿/감사로그/웹훅/외부연동 관련 후보"
      - "PENDING_PENTEST 또는 PENDING_EXTERNAL 후보"
      - "FOLDED_INTO 후보"
      - "severity가 2단계 이상 변한 후보"
      - "business_relevance=high 후보"
    output: "verify_queue 섹션과 omission_audit 섹션에 기록"

  3_VA_Negative_Reversal:
    action: |
      VA의 Negative_Findings에 명시된 '안전' 판단 각각에 대해,
      Autonomous 세트와 대조하여 Autonomous가 동일 영역에서 위험을 찾았다면
      VA Negative를 '오판' 후보로 표시.
    output: "Negative Findings 중 뒤집힌 개수 / 전체 개수"

  4_Coverage_Gap_Detection:
    action: |
      소스코드 주요 디렉토리/패키지를 Glob으로 나열하고,
      Autonomous와 VA 어느 쪽에도 Finding 또는 Negative로 언급되지 않은
      디렉토리를 '완전 커버리지 갭'으로 표시.
    output: "미커버 디렉토리 목록 → Deep Audit 후보"

  4_5_Classification_Completeness_Gate:
    action: |
      Raw ledger의 모든 candidate가 최종 상태를 갖는지 검증한다.
      UNCLASSIFIED가 1건이라도 있으면 convergence_ready=false로 반환한다.
      classification_complete와 호환 필드 publish_allowed는 미분류가 없는지만 나타낸다.
      점수 0점이나 PENDING/BACKLOG만으로 false를 요구하지 않는다. 실제 발행 게이트와는 별개다.
      구형 report-compose가 publish_allowed=false/publication_check=not_performed를 기록한 인덱스는
      원장의 분류 완결성 플래그와 의미가 다르다. 이 차이를 취약점·증거 부족 이의로 만들거나,
      원장 값을 강제로 false로 맞추라고 요구하지 말고 메타데이터 호환성 문제로 Lead에 보고한다.
    checks:
      - "FOLDED_INTO → folded_into target 존재"
      - "PENDING_EXTERNAL → required_access/external_system 존재"
      - "PENDING_PENTEST → pentest route 존재"
      - "FALSE_POSITIVE → counter-evidence 존재"
      - "OUT_OF_SCOPE → scope reason 존재"
    output: "classification_completeness = {total, classified, unclassified, classification_complete, publish_allowed, publish_allowed_scope}"

  5_Free_Exploration_Check:
    action: |
      R0.5의 `3_Free_Exploration` 결과(비즈니스 로직, 동시성, 암묵적 신뢰 등)를
      다시 꺼내 VA 보고서와 대조. VA가 다루지 않은 카테고리는 모두
      Autonomous_Only로 분류된다.

  6_AST_Pattern_Gap:
    trigger: "ast-context.yaml이 존재할 때"
    action: |
      R0.5에서 AST/semgrep이 탐지했으나 VA 보고서에 대응 Finding이 없는
      패턴을 Autonomous_Only 후보로 추가 분류한다.
      특히 LLM이 놓치기 쉬운 패턴에 집중:
      - semgrep findings 중 VA/Pentest가 커버하지 않은 항목
      - ast-grep 패턴 중 VA가 언급하지 않은 sink/source 위치
      - call_graph의 dead code 중 보안 관련 함수
    output: "추가 Autonomous_Only 후보 → 02b_verify_gap에 AST 출처 명시"
```

### 과신(Over-confidence) 샘플링 게이트

```yaml
Over_Confidence_Gate:
  trigger:
    expression: "len(va_negative_findings) > len(va_findings) * 1.5"
    의미: "VA가 너무 많은 영역을 '안전'으로 분류 — 과신 신호"
  action:
    - "VA Negative 전량을 R4 Step 3에 투입 (샘플링 아닌 전량 검증)"
    - "뒤집힌 Negative 비율이 5% 이상이면 Lead에게 VA 재실행 권고"
    - "감사 로그(engagement_dir/audit.log)에 게이트 발동 기록"
```

```yaml
# R4 후반부 — Negative/커버리지 검사 (위 R4_Methodology의 Step 6에서 이어짐)
R4_Negative_And_Coverage_Checks:

  7_Healthy_Pattern_Reversal:
    action: |
      보고서의 "건전한 패턴 ✅" 목록 각각에 대해 반박을 시도한다.
    questions:
      - "이 Healthy 판정의 증거가 Observed인가?"
      - "이 Healthy 판정이 라이브러리 기본값에 의존하는가?"
      - "이 Healthy 판정이 부분적으로만 적용되어 있는가?"
        (예: 일부 헤더만 설정, 일부 API만 인증)

  8_Credential_Exposure_Recheck:
    action: |
      A1 Credential_Exposure_Boundary 질문을 독립적으로 재수행한다.
    methodology: |
      1. 인증 자격 증명의 저장/전달 위치를 코드에서 재식별
      2. 각 위치의 접근 주체 열거
      3. 공격 벡터의 도달 범위 열거
      4. 접근 주체 ∩ 공격 도달 범위 평가
      5. 보고서의 판단과 비교 → 불일치 시 신규 Finding 후보

  9_Attack_Chain_Completeness:
    action: |
      각 Finding의 공격 체인에서 누락된 전제 조건이나
      보고되지 않은 중간 단계가 있는지 확인한다.
    example: |
      F-003 공격 체인: "세션 탈취 → 지갑 등록 → 출금"
      질문: "세션 탈취"의 구체적 벡터가 보고서에 분석되었는가?
      → F-012가 누락되었다면 여기서 발견

  10_Dimension_Coverage_Check:
    action: |
      8개 아키텍처 차원(A1-A8) 각각에 대해
      보고서에 최소 하나의 Finding 또는 명시적 "Healthy" 판정이 있는지 확인한다.
    check: |
      - 특정 차원에 Finding도 Healthy 판정도 없으면 → "분석 누락 가능" 경고
      - 활성 도메인(Backend, Frontend, Web3 등)별로 차원 커버리지 확인

  11_CWE_OWASP_Coverage_Check:
    action: |
      knowledge-base/patterns/coverage-matrix.yaml을 Read로 로드하고,
      프로젝트의 활성 도메인/언어에 해당하는 CWE Top 25 항목을 필터링한다.
      
      각 해당 CWE에 대해:
      1. 보고서의 Finding 중 해당 CWE가 Reference에 존재하는가?
      2. 보고서의 Negative Findings에서 해당 CWE 영역이 "안전" 판정되었는가?
      3. 위 둘 다 없으면 → 해당 CWE의 매핑 차원(dimensions)을 확인하고
         해당 차원 분석에서 관련 이슈가 커버되었는지 재확인
      4. 커버 확인 불가 → "CWE Coverage Gap" 경고 + 신규 Finding 후보로 등록
    
    owasp_check: |
      OWASP Top 10 각 항목에 대해서도 동일 프로세스 수행.
      활성 API 도메인이면 OWASP API Top 10도 포함.
    
    output: |
      Section 4 (Missing Findings)에 커버리지 매트릭스 추가:
      
      ### CWE/OWASP 커버리지
      | Standard | ID | 이름 | 해당 여부 | 커버 상태 | 관련 Finding |
      |----------|----|------|---------|---------|------------|
      
      커버 상태:
      - ✅ Covered: Finding 또는 Negative Finding에서 확인됨
      - ⚠️ Implicit: 해당 차원에서 간접 커버 (명시적 CWE 매핑 없음)
      - ❌ Gap: 커버리지 확인 불가 — 신규 탐색 필요
```

---
