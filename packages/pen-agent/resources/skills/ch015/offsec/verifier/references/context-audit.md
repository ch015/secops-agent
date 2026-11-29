> 로드 시점: R1.5 → R1.7 → R1.8, R1-Unified 후반. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase R1.5: Prerequisites Audit (전제조건 검증)

VA가 각 Finding에 부여한 **공격 전제 조건 분석 (Step 1.7)** 결과를 독립적으로 재평가합니다.

```yaml
R1_5_Methodology:

  목적: |
    VA의 전제조건 분석이 정확한지 검증한다:
    - category 분류가 적절한가?
    - defense_survives 판정이 올바른가?
    - adjusted_feasibility가 합리적인가?
    - 포괄 그룹 묶음이 논리적인가?

  검증_항목:

    1_카테고리_재확인: |
      각 Finding의 prerequisites.category가 실제 배포 환경에 부합하는지 확인:
      - "cloud_provider"로 분류된 Finding: 실제로 프로바이더 관리형 인프라가 전제인가?
        (예: 자체 호스팅 DNS를 AWS Route53으로 잘못 분류하지 않았나?)
      - "internal_network"로 분류된 Finding: 실제로 VPC 내부만 경유하는가?
        (예: 외부 도메인 경유를 간과하지 않았나?)
      - "supply_chain"으로 분류된 Finding: T(이론적)로 과소평가하지 않았나?
        (실제 공급망 공격 사례 참고: SolarWinds, event-stream, ua-parser-js)

    2_defense_survives_재검증: |
      "defense_survives: false" 판정의 논리적 타당성:
      - 전제 침해 시 해당 방어선이 의존하는 자원(키, 인프라)도 같이 침해되는가?
        (예: JWKS가 같은 AWS에 있으면 → AWS 침해 시 JWKS도 조작 → 로컬 검증 무력화 → false 타당)
      - 방어선이 전제와 독립적인 자원을 사용하는가?
        (예: AMQP HMAC key가 Vault에 있고, 침해 전제가 config_file이면
         Vault ≠ config_file → defense_survives: true가 맞음)

    3_포괄_그룹_논리성: |
      - 같은 그룹에 묶인 Finding들이 실제로 같은 전제를 공유하는가?
      - 다른 그룹에 있지만 실제로 같은 전제인 Finding이 있는가?
      - compound 전제 (2개 이상 카테고리 조합)의 AND/OR 논리가 맞는가?

    4_과대_평가_탐지: |
      cloud_provider defense_survives=false인데 실전 Feasibility를 HIGH 이상으로
      유지한 경우 → 과대 평가 이의 제기 (T로 조정 권고)

    5_과소_평가_탐지: |
      supply_chain 카테고리를 T로 판정한 경우
      → 실제 사례 존재 여부 + 해당 패키지의 공격 이력 확인
      → 과소 평가 시 L-M으로 상향 이의 제기

  출력: |
    Prerequisites Audit 결과를 이의 목록에 포함:
    [{finding_id, type: "prerequisites_dispute", reason, instruction}]
```

---

## Phase R1.7: Asset Value Audit (자산 가치 검증)

VA가 Finding에 부여한 `Asset_Value` 태그가 Recon Asset Register와 일치하는지 독립 검증합니다.

```yaml
R1_7_Checklist:
  1_태그_일치성: "각 Finding의 Asset_Value가 Asset Register의 해당 엔티티 가치 등급과 일치하는가? 불일치 시 objection: asset_value_mismatch"
  2_CROWN_JEWEL_커버리지: "각 CROWN_JEWEL 엔티티에 범위·검토 근거·결론 또는 미검증 조건이 기록됐는가? Finding 0건도 유효하며 검토 기록 부재만 crown_jewel_uncovered 경고"
  3_과대_태깅: "Asset Register에 없는 엔티티를 CROWN_JEWEL/HIGH로 태그한 Finding이 있는가? 과대 시 objection: asset_inflation"
  4_BIS_대조: "검증된 Asset_Value로 Business Impact Score를 재계산하여 VA 보고서와 5% 이내인가? 차이 시 원인 Finding 식별 + 이의 제기"
  가중치: "CROWN_JEWEL ×2.0, HIGH ×1.5, MEDIUM ×1.0, LOW ×0.5"
```

---

## Phase R1.8: Impact Gate Audit (비즈니스 영향 게이트 검증)

VA의 Step 1.8(비즈니스_영향_증명_게이트)에서 수행한 3 Proofs 판정을 독립 재검증합니다.

```yaml
R1_8_Checklist:

  대상: "모든 Finding (Confirmed_Vulnerability + Structural_Weakness 모두)"

  1_Confirmed_재검증:
    대상: "Classification = Confirmed_Vulnerability인 Finding"
    action: |
      3 Proofs(What/So_What/How) 각각을 독립적으로 재평가한다.
      - What: 명시된 자산/데이터가 실제로 영향받는가? Asset Register와 대조.
      - So_What: 공격 결과가 구체적이고 현실적인가? 추상적 위험("보안 위반")은 불충분.
      - How: Step 1(도달 가능성)에서 확인한 경로가 실제 존재하는가?
    판정:
      3_Proofs_유효: "Confirmed 유지"
      임의_Proof_불충분: |
        objection: impact_gate_overclassified
        권고: "Structural_Weakness로 재분류 검토"

  2_Structural_Weakness_재검증:
    대상: "Classification = Structural_Weakness인 Finding"
    action: |
      VA가 FAIL 판정한 Proof를 재평가한다.
      - 실제로 비즈니스 영향이 있는데 VA가 과소 판정한 것은 아닌가?
      - 서비스 컨텍스트를 재검토하여 Confirmed로 승격해야 할 Finding이 있는가?
    판정:
      FAIL_유효: "Structural_Weakness 유지"
      FAIL_부당: |
        objection: impact_gate_underclassified
        권고: "Confirmed_Vulnerability로 승격 검토 + 원래 심각도 복원"

  3_Anti_Pattern_탐지:
    checks:
      - "전체 Finding 중 Structural_Weakness 비율이 60% 초과 → objection: excessive_structural_weakness (점수 인위 상승 의심)"
      - "CRITICAL/HIGH Finding이 Structural_Weakness로 다운그레이드된 경우 각각 근거 강도 재확인"
      - "So_What에서 이론적 위험만으로 Confirmed 통과한 항목이 있는가?"

  4_Score_영향_검증:
    action: |
      Impact Gate 재분류 결과를 반영하여 Security Score를 재계산한다.
      VA 보고서 Score와 차이가 5점 초과 시 원인 Finding 명시.
```

---
