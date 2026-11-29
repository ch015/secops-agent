> 로드 시점: Phase 4.5, 도달성/보상 제어 확인. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 4.5: 분석 결과 자체 검증 (Self-Verification)

```yaml
Self_Verification:
  목적: |
    인프라 Finding의 오탐(과대 평가)을 최소화한다.
    각 Finding에 대해 아래 2단계를 실행한다.

  Step_1_도달_가능성_검증:
    설명: "취약 설정이 실제 공격 경로에서 도달 가능한가?"
    절차:
      - "해당 설정이 프로덕션에 적용되는지 확인 (환경별 분기)"
      - "해당 리소스가 외부에서 접근 가능한지 네트워크 설정 확인"
      - "도달 불가능하면 Feasibility를 THEORETICAL로 재평가"

  Step_2_보상_제어_확인:
    설명: "다른 레이어에서 동일 위협을 차단하는 보상 제어가 있는가?"
    프로토콜: "common/compensating-control.md의 4단계 프로토콜을 실행한다."
    예시:
      - "Security Group이 과도하지만 VPC 내부에서만 접근 가능"
      - "컨테이너가 root이지만 read-only 파일시스템 + no-new-privileges"
    원칙:
      - "보상 제어의 존재 ≠ 위협 차단 — 유효성이 설정에서 입증되어야 한다"
      - "Effective_Complete(1단계 하향)/Effective_Narrow(0.5단계 하향+태그) 판정 외에는 원래 심각도를 유지한다 (compensating-control.md Step 4가 정본)"

  적용_우선순위: "모든 Finding에 Step 1~2 필수"
```

---

