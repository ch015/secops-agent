> 로드 시점: Phase 4.7, 보고서 작성 전 ledger + plan 생성. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase 4.7: Raw Candidate Ledger 생성

> Phase 5 보고서 생성 전에 모든 취약점 후보를 구조화 파일로 보존합니다.
> Final report에 포함하지 않는 후보도 삭제하지 않고 상태 분류로 수렴합니다.

```yaml
Raw_Candidate_Ledger:
  목적: |
    탐지는 recall 우선, 검증은 precision 우선으로 분리한다.
    VA가 발견한 후보가 최종 보고서 작성 과정에서 조용히 사라지는 것을 금지한다.
    최종 보고서/백로그/펜테스트 계획은 모두 이 ledger에서 파생되어야 한다.

  생성_시점: "Phase 4.5 Evidence Verification 완료 직후, Phase 5 Report 진입 전"
  저장_경로: "engagement_dir/01_va_raw_findings_ledger-<round>.yaml"
  스키마: "templates/raw-findings-ledger.template.yaml"
  검증_계약: |
    신규 후보는 reasoning_contract_version: 3과 reasoning을 기록한다.
    claim / observed_facts(file,line) / unverified_conditions / next_checks /
    decision_criteria(confirm,refute)를 증거 패킷과 원본 확인 결과로 채운다.
    claim_scope / current_use / impact / dependency_review로 현재 사용·보안 영향·기본값을 구분한다.
    관련 의존성은 resolved version과 그 버전의 1차 자료, advisory 적용 경로를 연결한다.
    보안 강화·비활성 코드·버전 목록을 현재 확정 취약점 점수에 포함하지 않는다.
    미검증 핵심 조건이 남으면 CONFIRMED/DOWNGRADED/FALSE_POSITIVE로 닫지 않는다.
    패킷의 generic 질문을 복사하는 것으로 끝내지 말고 후보별 확인 작업으로 구체화한다.
    구버전 ledger 허용은 호환성일 뿐 신규 후보의 계약 생략 근거가 아니다.

  기록_대상:
    - "최종 Finding으로 승격한 모든 후보"
    - "MEDIUM 이상으로 1회라도 분류된 후보"
    - "인증/인가/결제/배포/시크릿/감사로그/웹훅/외부연동 관련 후보"
    - "외부 시스템 또는 인증 테스트 전제가 있어 확정 불가한 후보"
    - "다른 Finding에 흡수되는 후보"
    - "영향도는 낮지만 코드 결함이 명확한 후보"
    - "Verifier/Pentest가 후속 검증해야 할 Pending 후보"

  금지:
    - "최종 보고서에 넣지 않는다는 이유로 후보 삭제"
    - "Severity가 LOW/MEDIUM이라는 이유만으로 ledger 미기록"
    - "다른 Finding에 접었다고 원본 후보 미기록"
    - "외부 시스템 전제가 필요하다는 이유로 Out of Scope 처리"

  후보_상태:
    CANDIDATE: "검증 전 원시 후보"
    CONFIRMED: "코드/라이브 증거로 유효 취약점 확정"
    DOWNGRADED: "유효하나 심각도 하향 — final_mapping.downgrade_reason 필수 (report-gate 차단 필드)"
    FOLDED_INTO: "상위 Finding에 흡수됨 — folded_into 필수"
    BACKLOG: "유효하나 score-impacting Finding은 아님"
    EXCLUDED: "engagement 출력 필터로 제외 — exclusion_reason 또는 excluded_category 필수"
    PENDING_PENTEST: "라이브/인증/비즈니스 플로우 검증 필요 — routing.pentest_route + routing.pentest_plan_id 필수"
    PENDING_EXTERNAL: "repo 밖 시스템/운영 접근 확인 필요 — routing.required_access 또는 routing.external_system 필수"
    FALSE_POSITIVE: "반증 근거로 기각 — counter-evidence 필수"
    OUT_OF_SCOPE: "명시적 범위 밖 — scope reason 필수"
    DISPUTED: "VA/Verifier/Pentest 합의 실패 — CISO 처리 필요, final_mapping.dispute_reason 필수"
    UNCLASSIFIED: "발행 금지 상태"

  필수_필드:
    - "candidate_id"
    - "title"
    - "source_phase"
    - "severity_initial"
    - "severity_current"
    - "dimension"
    - "affected_instances"     # 이 취약점이 영향을 주는 endpoint/function/file/asset/flow 목록
    - "root_cause_location"    # 근본 원인 코드 위치 (file:line). Convergence에서 동일 위치 후보를 자동 그룹핑하여 FOLDED_INTO 판정에 사용
    - "remediation_key"        # 수정 방법 한 줄 슬러그. 같은 key = 같은 수정 = fold 후보. 예: "add-auth-to-testbed", "mask-webhook-body"
    - "final_status"
    - "evidence.class"
    - "evidence.locations 또는 live_evidence"
    - "validity.reachable"
    - "validity.business_relevance"
    - "validity.exploit_path"
    - "routing.verify_required"
    - "routing.pentest_route"
    - "(PENDING_PENTEST) routing.pentest_plan_id — 아래 Pentest_Plan_초안의 scenario_id 연결"
    - "(PENDING_EXTERNAL) routing.required_access 또는 routing.external_system"
    - "(DOWNGRADED) final_mapping.downgrade_reason"
    - "(DISPUTED) final_mapping.dispute_reason"

  Pentest_Routing_초기값:
    LIVE_UNAUTH: "인증 없이 안전하게 검증 가능"
    LIVE_AUTH_LOW_PRIV: "낮은 권한 세션 필요"
    LIVE_AUTH_ROLE_SPECIFIC: "특정 역할 세션 필요"
    LIVE_BUSINESS_FLOW: "테스트 데이터와 다단계 업무 흐름 필요"
    EXTERNAL_SYSTEM_REQUIRED: "repo 밖 서비스/worker/운영 접근 필요"
    CONFIG_REVIEW_ONLY: "라이브 검증보다 설정/코드 리뷰가 적합"
    NOT_SAFE_WITHOUT_APPROVAL: "명시 승인 전 실행 금지"

  후보_0건_완료: |
    단일 통합 raw ledger의 candidates: []와 assessment를 기록한다.
    assessment.status=completed, no_findings_reason(실제 검토 사유), source_manifest_hash,
    unverified_conditions=[]가 필수다. manifest는 inventory_complete=true 및 소스 1개 이상이어야 한다.
    부분 완료/미검증 조건이 있으면 이 계약으로 발행하지 않는다. 가짜 후보 생성 금지.

  발행_게이트:
    - "UNCLASSIFIED 후보가 1건이라도 있으면 Phase 5 최종 보고서 발행 금지"
    - "PENDING_PENTEST 후보는 pentest-plan.template.yaml에 1:1 라우팅되어야 함 — 후보의 routing.pentest_plan_id에 plan scenario_id 기록"
    - "PENDING_EXTERNAL 후보는 routing.required_access 또는 routing.external_system이 명시되어야 함"
    - "DOWNGRADED 후보는 final_mapping.downgrade_reason이 명시되어야 함"
    - "FOLDED_INTO 후보는 상위 finding_id가 명시되어야 함"
    - "EXCLUDED 후보는 exclusion_reason 또는 excluded_category가 명시되어야 함"
    - "FALSE_POSITIVE 후보는 반증 근거가 명시되어야 함"

# ⚠️ 생성 순서: 오케스트레이터가 발행 전 report-gate.js를 능동 호출(설계 A 1차 방어선,
# PreToolUse 훅은 활성화 시 보조)하며 ledger + pentest plan을 함께 읽으므로,
# pentest plan 초안은 보고서 작성 "이전"에 존재해야 한다.
Pentest_Plan_초안:
  생성_시점: "Phase 4.7 Raw Candidate Ledger 저장 직후, Phase 5 보고서 작성 이전 (필수 순서)"
  저장_경로: "engagement_dir/01_va_pentest_plan-<round>.yaml"
  # 라운드별 접두 규칙(va-auditor.md storage 기준): 1차(initial)=01_..-1st, 2차(feedback)=03_..-2nd
  # 예: 2차 라운드는 01_가 아니라 03_va_pentest_plan-2nd.yaml
  스키마: "templates/pentest-plan.template.yaml"
  절차: |
    ledger의 PENDING_PENTEST 후보를 pentest-plan.template.yaml 스키마로 1:1 라우팅한다.
    각 scenario에 candidate_id를 기록하고, ledger 후보의 routing.pentest_plan_id에
    해당 scenario_id를 역기록한다(양방향 연결).
    Pentest가 실제 테스트 방법을 자율 결정하되,
    VA는 필요한 전제조건과 안전 등급만 기록한다. 계획 초안은 실행 완료가 아니다.
    정적 입증 후보는 verification_basis: static이며, 다른 후보의 라이브 계획 때문에 PoC를 강제하지 않는다.
  Gate: "PENDING_PENTEST 후보가 1건 이상인데 plan 파일이 없으면 Phase 5 진입 금지"
```

---
