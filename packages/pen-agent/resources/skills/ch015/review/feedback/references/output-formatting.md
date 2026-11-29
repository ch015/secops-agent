> 로드 시점: Phase 6, opinion/review 최종 출력 및 revision. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 6: Output Formatting (최종 출력)

```yaml
목적: "템플릿 기반으로 최종 문서를 조립하여 출력한다"

Step_6_1_템플릿_선택:
  opinion_mode: "templates/feedback-opinion.template.md (Opinion 섹션)"
  review_mode: "templates/feedback-opinion.template.md (Review 섹션, <!-- REVIEW MODE TEMPLATE --> 이후)"
  Unload: "표준 YAML (Phase 2에서 지침 추출 완료)"

Step_6_2_템플릿_렌더링:
  공통_섹션:
    - "프로젝트 메타 (이름, 일자, 버전, 입력 문서)"
    - "적용 표준 목록"
    - "문서 개요 (Phase 0 결과 요약)"
  opinion_mode_섹션:
    - "문서 섹션별 의견 (OP-NNN + 코드 예시 인라인)"
    - "체크리스트 (MUST → MUST NOT → SHOULD)"
    - "Risk Acceptance"
    - "부록: 표준 크로스 레퍼런스 (OP-ID × 표준 × 조항)"
  review_mode_섹션:
    - "Executive Summary (Severity 분포, 핵심 위험 3줄 요약)"
    - "Finding 상세 (Severity별 그룹)"
    - "표준 준수 Gap Analysis 표"
    - "체크리스트 (Severity 순)"
    - "Risk Acceptance Matrix"
    - "부록: 표준 크로스 레퍼런스 (Finding-ID × 표준 × 조항)"

Step_6_3_저장:
  opinion: "{report_dir}/ch015-{project}-{date}-opinion.md"
  review: "{report_dir}/ch015-{project}-{date}-review.md"
  fallback: "저장 경로가 없으면 출력만 수행"

Step_6_4_템플릿_미존재_시:
  절차: |
    템플릿 파일이 없으면 Phase 6에서 직접 마크다운을 조립한다.
    위 섹션 구조를 기반으로 출력. 템플릿은 가이드일 뿐 하드 의존성이 아님.
```

---

