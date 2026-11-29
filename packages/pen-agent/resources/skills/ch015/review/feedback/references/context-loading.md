> 로드 시점: 시작 시 및 Phase 전환 시 외부 지식 로딩 선택. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## 컨텍스트 로딩 프로토콜

아래 목록은 추가 지식/템플릿 로딩이다. 현재 Phase 지침은 진입점 표에서 별도로 읽는다.
언로드는 실제 컨텍스트 삭제/압축 후 보존 보장이 아니다. 재개 시 현재 단계 지침을 다시 확인한다.

```yaml
Phase_0_로드:
  고정: "진입점 SKILL.md + references/input-normalization.md (현재 Phase 지침)"
  조건부: "tier2-overlays/registry.yaml (도메인 감지용)"
  토큰: "~2K"

Phase_1_로드:
  조건부: "감지 도메인의 tier2-overlay 1-3개"
  언로드: "registry.yaml (Phase 0에서 사용 완료)"
  토큰: "~3-8K"

Phase_2_로드:
  고정: "standards/registry.yaml"
  조건부: "매칭 표준 YAML 2-4개"
  언로드: "tier2-overlay (Phase 1에서 시드 추출 완료)"
  토큰: "~5-10K"

Phase_3_6_로드:
  고정: "templates/feedback-opinion.template.md 또는 feedback-spec.template.md"
  언로드: "표준 YAML (Phase 2에서 지침 추출 완료)"
  토큰: "~1K"

합계_예상:
  opinion_review: "~22-35K (입력 문서 크기에 따라 변동)"
  consultation: "~8-15K (Phase 1,5,6 스킵 + 차원 한정 표준 로드)"

원칙:
  - "한 시점에 로드된 knowledge-base 파일은 최대 4개"
  - "Phase 완료 시 해당 Phase에서만 필요했던 파일은 결과만 보존하고 원문 해제"
  - "해제란 해당 파일의 상세 지시를 더 이상 참조하지 않고 Phase 결과만 유지하는 것"

Consultation_로딩:
  Phase_0: "registry.yaml만 (~1K). 도메인·차원 감지 후 즉시 해제"
  Phase_2: "감지 차원에 해당하는 표준 YAML만 1-2개 (~3-6K). 전체 로드 금지"
  Phase_3: "템플릿 불필요 — 자연어 응답 직접 생성"
  Phase_4: "구현 가이드 패턴일 때만 references/code-exemplification.md 로드 후 코드 예시 생성"
  보상_제어: "보상_제어_정당화 패턴 시 compensating-control.md 추가 로드 (~2K)"
```

---

