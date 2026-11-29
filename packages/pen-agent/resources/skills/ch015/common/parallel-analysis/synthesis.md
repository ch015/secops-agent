> 로드 시점: Phase 3, 검증된 결과 통합/보고. [진입점](../parallel-analysis.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 3: 통합 보고서 (Synthesis)

통합 점수 산출 전 [점수 정본](../../offsec/va/references/scoring.md)의 Strict_Formula_Enforcement를 읽는다.

```yaml
Synthesis:
  구성:
    1_Unit_Summary: |
      각 Unit별 독립 분석 결과 요약
      ┌──────────┬────────┬───────┬───────┬───────┬────────┐
      │ Unit     │ Score  │ CRIT  │ HIGH  │ MED   │ LOW    │
      ├──────────┼────────┼───────┼───────┼───────┼────────┤
      │ frontend │ 72/100 │ 1     │ 3     │ 5     │ 2      │
      │ backend  │ 65/100 │ 2     │ 4     │ 3     │ 1      │
      │ infra    │ 88/100 │ 0     │ 1     │ 2     │ 1      │
      └──────────┴────────┴───────┴───────┴───────┴────────┘

    2_Trust_Verification_Result: |
      신뢰 가정 검증 결과 매트릭스
      VERIFIED / CONTRADICTED / UNVERIFIED 분포

    3_Cross_Boundary_Findings: |
      교차 검증에서 발견된 신규 Finding (CB-XXX)
      개별 Unit에서 발견 불가했던 컴포넌트 간 취약점

    4_Systemic_Issues: |
      3+ Unit에서 반복되는 구조적 문제
      공통 근본 원인 + 공통 수정 방안

    5_Integrated_Score: |
      전체 프로젝트 통합 점수
      산출: 모든 Unit의 Finding + Cross-Boundary(CB-XXX) + Systemic(SYS-XXX)
      Finding을 단일 목록으로 통합한 후, 단일 공식으로 재산출한다:
        Score = 100 - (CRITICAL × 25 + HIGH × 10 + MEDIUM × 3 + LOW × 1)
      ⚠️ Unit별 점수의 가중 평균이 아니다 — 전체 Finding 통합 후 재산출
        (large-scale-flow.md Step_6_통합_Score_산출과 동일 원칙).
      ⚠️ Unit 유형별 가중치, Cross-Boundary 별도 감점 등 공식 외 가산/감산을
        금지한다 (skills/ch015/offsec/va/references/scoring.md의 Strict_Formula_Enforcement).
        CB/SYS Finding도 부여된 심각도로 동일 공식에만 반영한다.

    6_Merged_Roadmap: |
      전체 프로젝트 수정 우선순위
      Cross-Boundary > Systemic > Individual 순서

  Finding_ID_체계:
    Unit별: "F-{unit_id}-{NNN} (예: F-U1-001, F-U2-003)"
    Cross_Boundary: "CB-{NNN} (교차 검증 발견)"
    Systemic: "SYS-{NNN} (3+ Unit 반복 패턴)"

  storage:
    unit_reports: "{unit_id}_va_result.md"
    trust_assumptions: "{unit_id}_trust_assumptions.yaml"
    cross_reference: "00_cross_reference_result.md"
    synthesis: "00_parallel_synthesis.md"
```

---
