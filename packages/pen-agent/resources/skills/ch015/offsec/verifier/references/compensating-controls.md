> 로드 시점: R1 또는 R4, 보상 제어로 완화한 주장 검증. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## 보상 제어 재검증 (Compensating Control Re-Verification)

```yaml
Reference: "common/compensating-control.md"

When_To_Apply: |
  Phase R1 (Evidence Audit) 또는 R4 (Missing Finding Probe)에서
  원본 보고서가 보상 제어를 근거로 심각도를 완화한 경우,
  common/compensating-control.md의 4단계 프로토콜로 재검증한다.

Protocol:
  1_Identify: "보상 제어로 판단된 메커니즘의 존재 확인"
  2_Verify_Config: "설정 파일에서 보상 제어의 구현 확인"
  3_Evaluate_Effectiveness: "보상 제어가 원본 위협을 실제로 차단하는지 평가"
  4_Document: |
    재검증 결과를 Section 1 (Evidence Audit) 또는
    Section 5 (Revised Assessment)에 기록

Key_Principle: |
  보상 제어의 존재(Presence)와 유효성(Effectiveness)은 별개의 판단이다.
  원본 보고서가 존재만으로 완화 판정한 경우 유효성을 코드에서 재확인한다.
```

---

