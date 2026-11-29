> 로드 시점: R2 → R3 → R3.5, R1-Unified 완료 후 항상. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase R2: Cross-Finding Dependency (교차 의존성 분석)

Finding 간 심각도 연쇄를 식별합니다.

```yaml
R2_Methodology:

  1_Extract_Prerequisites:
    action: |
      각 Finding의 공격 체인에서 전제 조건을 추출한다.
    example:
      F-003:
        attack_chain:
          - "Step 1: 피해자 세션 획득 ← 전제 조건"
          - "Step 2: /api/wallet/register 호출"
          - "Step 3: /api/vault/withdraw-request 호출"
        prerequisites:
          - "세션 탈취 가능 (→ F-012, F-010과 연관)"

  2_Build_Dependency_Graph:
    action: |
      전제 조건과 다른 Finding을 매칭하여 의존성 그래프를 생성한다.
    structure:
      nodes: "각 Finding"
      edges: "Finding A의 해소 → Finding B의 심각도 변동"
      direction: "영향 방향"
    example: |
      F-012 (세션 토큰 보호) ──해소 시──→ F-003 심각도 ↓ (HIGH → MEDIUM)
      F-012 (세션 토큰 보호) ──해소 시──→ F-010 심각도 ↓ (HIGH → MEDIUM)
      F-010 (CSP 미설정)     ──해소 시──→ F-012 영향도 ↓ (XSS 난이도 상승)

  2_5_Quantitative_Correction:
    trigger: "ast-context.yaml이 존재하고 VA/Pentest 보고서에 정량 주장이 포함된 경우"
    action: |
      VA/Pentest의 수량 주장을 동일 소스 버전·쿼리·범위의 AST 관찰 카운트와 대조한다.
      호출 수, 패턴 매치 수, 취약점 수를 구분한다. 파싱/탐색/출력 제한이 있으면
      관찰 수를 전수 카운트로 교체하지 않는다.
    procedure:
      - VA/PT 보고서에서 수량 표현 추출 ("~N개", "다수", "대부분", "N개 이상")
      - analysis_health와 스캔 범위를 확인한 뒤 AST 또는 ast-grep 관찰 수 확보
      - 불일치 시 Objection(type: quantitative_correction) 발행
      - 관찰 수와 미처리 범위·제약을 함께 기록
    output: |
      quantitative_corrections: [{finding_id, claim, ast_count, correction}]
    principle: |
      불일치는 재검증 대상이다. AST 수치는 실제 관찰 범위에만 유효하며,
      양쪽 중 어느 결과도 자동 정답으로 간주하지 않는다.
      계약/신규 후보 reasoning v3은 docs/analysis-contract.md를 따른다.

  3_Identify_Keystone_Findings:
    action: |
      의존성 그래프에서 "핵심 노드"를 식별한다.
      핵심 노드: 해소 시 다른 Finding의 심각도에 가장 큰 영향을 미치는 Finding.
    output: |
      핵심 노드 목록 + 각 노드 해소 시 영향받는 Finding 수와 심각도 변동 폭

  4_Detect_Circular_Dependencies:
    action: |
      순환 의존성을 탐지한다.
    example: |
      "F-010 해소 → F-012 영향도 감소" 와
      "F-012 해소 → F-010 심각도 감소" 가 동시에 존재하면
      → 두 Finding을 함께 해소해야 최대 효과. 수정 로드맵에 반영.
```

---

## Phase R3: Severity Sensitivity (심각도 민감도 분석)

각 Finding의 심각도가 다른 조건에 얼마나 민감한지 분석합니다.

```yaml
R3_Methodology:

  1_Per_Finding_Sensitivity:
    action: |
      각 Finding에 대해 아래 질문을 적용한다:
    questions:
      - "이 Finding의 전제 조건 중 하나가 '해소됨'이면 심각도가 어떻게 변하는가?"
      - "이 Finding의 전제 조건 중 하나가 '보고서보다 심각'하면 심각도가 어떻게 변하는가?"
      - "이 Finding이 해소되면 다른 Finding의 심각도에 어떤 영향을 주는가?"

  2_What_If_Scenarios:
    action: |
      --assume 인자가 제공된 경우, 해당 조건을 적용하여
      전체 Finding 목록의 심각도를 재계산한다.
    example:
      assume: "F-012 mitigated (HttpOnly 적용)"
      result:
        F-003: "HIGH → MEDIUM (세션 탈취 난이도 상승, but 아키텍처 결함 잔존)"
        F-010: "HIGH → MEDIUM (CSP가 유일한 방어선이 아니게 됨)"
        Score: "52 → 62 (D등급 유지, but CRITICAL 3건 → 3건 변동 없음)"

  3_Severity_Stability_Rating:
    action: |
      각 Finding의 심각도가 얼마나 안정적인지 평가한다:
    ratings:
      Stable: "다른 Finding의 해소와 무관하게 심각도 유지 (예: F-001 Rate Limiting)"
      Sensitive: "특정 Finding의 해소 시 심각도 변동 (예: F-003)"
      Dependent: "다른 Finding에 완전히 의존 (예: 세션 보호 없이만 존재하는 공격 체인)"
    output: "Finding별 안정성 등급 + 변동 시나리오"
```

---

## Phase R3.5: Score Independent Recalculation (점수 독립 재계산)

```yaml
R3_5_Methodology:
  trigger: "R1-Unified 완료 후 항상 실행 (심각도 변경 여부와 무관)"
  절차:
    1_Primary_Score: "검증 완료된 Finding 목록으로 ch015.config.json.scoring.securityScore 공식에 따라 Score 재계산. excludeCategories 필터 올바른지 확인."
    2_Composite_Pass: "4개 조건 독립 판정 (Score≥85, CRITICAL=0, HIGH≤2, CVSS≥9.0=0건 — 기준값 정본: ch015.config.json scoring.securityScore). VA 판정과 불일치 시 이의."
    3_BIS_재계산: "R1.7에서 검증된 Asset_Value 기반으로 Business Impact Score 재계산. VA 보고서와 대조."
  regulated_추가: "Unverified 증거 비율 < 10% + 모든 CRITICAL/HIGH에 CVSS 기록 확인"
```

---

