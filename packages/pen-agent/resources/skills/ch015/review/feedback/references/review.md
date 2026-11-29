> 로드 시점: Phase 3, review 모드만. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

### Mode: Review (검토 의견서)

Risk Acceptance 작성 절차는 [Phase 5 체크리스트](checklist.md)를 해당 단계에서 읽는다.

```yaml
목적: "위협별 CRITICAL/HIGH/MEDIUM/LOW 보안 검토 Finding을 생성한다"

Severity_Levels:
  CRITICAL:
    정의: "Go-Live 차단. 법적 제재, 대규모 금전 손실, 인증 실패 초래"
    ID: "C-{NN}"
    시한: "출시 전 필수 해결"
    예시: "PAN 데이터 평문 저장 — PCI DSS 인증 불가"
  HIGH:
    정의: "30일 내 수정 필요. 보안 인시던트 발생 확률 높음"
    ID: "H-{NN}"
    시한: "30일"
    예시: "JWT 서명 검증 누락 — 토큰 위조 가능"
  MEDIUM:
    정의: "90일 내 권고. 보상 제어로 단기 완화 가능"
    ID: "M-{NN}"
    시한: "90일"
    예시: "API rate limiting 미설계 — DDoS 취약"
  LOW:
    정의: "개선 제안. 운영 비효율 또는 감사 지적 위험"
    ID: "L-{NN}"
    시한: "백로그"
    예시: "에러 응답에 내부 스택 트레이스 포함 가능성"

Dual_Perspective:
  QSA_view: "표준 준수 Gap 중심 — 어떤 조항을 충족하지 못하는가"
  CISO_view: "비즈니스 리스크 중심 — 이 Gap이 사업에 미치는 영향은 무엇인가"

Quality_Gate:
  - "CRITICAL은 법적/재무/인증 영향이 명확할 때만 부여"
  - "모든 Finding에 표준 근거 + 비즈니스 영향 + 권고 조치 포함"
  - "표준 준수 Gap Analysis 표 필수 (표준 × 조항 × Finding ID × 준수 상태)"
  - "Risk Acceptance 섹션 필수 (references/checklist.md의 Phase 5 참조)"

Output_Format:
  per_finding:
    id: "C-01 | H-01 | M-01 | L-01"
    severity: "CRITICAL | HIGH | MEDIUM | LOW"
    title: "Finding 제목 (한글)"
    section_ref: "원본 문서 섹션"
    description: "문제 설명 — QSA 관점"
    business_impact: "비즈니스 영향 — CISO 관점"
    basis: "표준/규제 근거"
    recommendation: "권고 조치 (알고리즘·파라미터 수준)"
    timeline: "수정 시한"
```
