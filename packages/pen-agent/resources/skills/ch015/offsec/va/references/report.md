> 로드 시점: Phase 5 및 5T, 보고서/Negative/Tier 작성. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase 5: 보고서 + 영향도 분석

{project_root}/templates/va-report.template.md 참조

보고서 작성은 [원장 기반 보고서 계약](../../../common/report-artifacts.md)을 기본으로 한다.
Phase 4.7 원장과 작성한 설명 섹션으로 `report-compose` → `report-save` → `report-check`를
수행한다. Phase 5.1의 인덱스도 이때 함께 생성하므로 보고서에서 메타데이터·줄번호를 재추출하지 않는다.
initial/grouped/targeted/feedback 모두 동일하며, 아래 Negative Findings·Tier 규칙과 기존 상세
보고서 내용은 설명 섹션에 보존한다. Tier 판단 결과는 원장에 기록하고 조립기가 추론하지 않는다.

### Negative Findings (검토했으나 안전 판단 기록)

```yaml
Negative_Findings:
  목적: |
    분석 중 검토했으나 "안전하다"고 판단하여 Finding으로 보고하지 않은 항목을 기록한다.
    이것은 Verifier Agent가 VA의 "안전 판단"을 독립 재검증할 수 있게 하여
    확증편향(안전하다고 믿고 싶은 편향)을 차단한다.

  기록_의무: |
    아래 경우에 Negative Finding을 기록한다:
    1. 보안 메커니즘을 검토했으나 적절히 구현되어 Finding이 아닌 경우
    2. 잠재적 위험을 발견했으나 보상 제어로 충분히 차단된 경우
    3. 코드 패턴이 의심스러웠으나 실제로는 안전한 경우

  기록_형식: |
    보고서의 "건전한 아키텍처 패턴 인식" 섹션에 아래를 포함:
    
    Negative_Findings:
      - area: "검토 영역 (예: A1 인증 — 세션 고정)"
        location: "file:line"
        checked: "무엇을 검토했는가"
        conclusion: "안전하다고 판단한 이유"
        evidence: "안전 판단의 코드 증거 (Observed/Unverified)"
        residual_risk: "잔여 위험 (있다면)"

  Verify_연계: |
    Verifier Agent의 Phase R4(누락 탐색)에서
    Anti-Anchoring Protocol의 2_VA_Negative_대조 단계에서
    이 Negative Findings를 독립 재검증한다.
```

---

## Phase 5T: Tier 분류 (보고서 프레젠테이션 전용)

> Phase 5 보고서 생성 시, 각 Finding을 아래 규칙에 따라 T1/T2/T3로 분류하여
> 보고서 섹션에 배치합니다. **프레젠테이션 전용** — Scoring에 영향 없음.

```yaml
Tier_Classification:
  purpose: |
    보고서 프레젠테이션 전용 분류. Finding을 실전 공격 가능성 기준으로
    3단계(T1/T2/T3)로 분류하여 독자가 우선순위를 직관적으로 파악하게 한다.
    ⚠️ Scoring에 영향 없음 — Security Score는 기존 공식(CONFIRMED+DOWNGRADED 기준
    severity×count)으로 산출하며 Tier와 무관하다.

  classification_rules:
    T1_Exploitable: |
      다음을 **모두** 만족하는 CONFIRMED/DOWNGRADED Finding:
      1. prerequisite_category = "none"
      2. Impact Gate 3 Proofs 모두 PASS (What + So_What + How)
      3. compensating_control ≠ "Effective_Complete"
      4. classification = "Confirmed_Vulnerability"
      T1은 전제 조건 없이 현재 코드에서 바로 공격 가능한 취약점이다.

    T2_Code_Level: |
      다음을 만족하는 CONFIRMED/DOWNGRADED Finding 중 T1이 아닌 것:
      - classification = "Confirmed_Vulnerability" (필수 — Structural_Weakness는 T3)
      - prerequisite_category ≠ "none" (공격에 전제 필요), 또는
      - compensating_control = "Effective_Complete" (유효 보상 존재)
      T2는 코드에 취약점이 존재하나 현재 실전 공격면이 제한적이다.
      전제 조건이 변하면 T1으로 승격될 수 있다.

    T3_Structural: |
      classification = "Structural_Weakness"인 Finding +
      configuration/resilience 관측 사항.
      Impact Gate FAIL이어서 비즈니스 영향을 입증하지 못한 항목이다.
      Score에 포함되지 않는다 (기존 Structural_Weakness 정책과 동일).

  evaluation_order: |
    T3 → T1 → T2 순으로 평가한다:
    1. classification = "Structural_Weakness" → T3 (최우선, Score 제외 대상 분리)
    2. T1 4조건 모두 만족 → T1
    3. CONFIRMED/DOWNGRADED + Confirmed_Vulnerability인데 T1 아닌 → T2
    4. PENDING_PENTEST/PENDING_EXTERNAL/BACKLOG 등 → Tier 미배정 (§6.5~§6.7에 배치)

  anti_gaming: |
    ⚠️ Tier 분류는 프레젠테이션 목적이다. Tier 결정이 Score에 영향을 주지 않으므로
    T1→T2 이동으로 Score를 조작할 동기가 없다. Score는 severity × count로만 산출된다.
    prerequisite_category, Impact Gate, compensating_control은 Phase 1~3에서 이미 확정되며
    Phase 5에서 Tier 배치를 위해 사후 변경하지 않는다.

  report_ordering: |
    보고서 내 Finding 배치 순서:
    1. §5 T1 — severity 내림차순 (CRITICAL → HIGH → MEDIUM → LOW)
    2. §6 T2 — severity 내림차순
    3. §6.3 T3 — Structural Weaknesses → Configuration → Resilience
    동일 severity 내에서는 CVSS 내림차순.

  template: "templates/va-report.template.md §5/§6/§6.3 참조"
```

---
