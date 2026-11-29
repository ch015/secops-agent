> 로드 시점: Phase 4.5, 보고서 작성 전. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase 4.5: 증거 독립 검증 (Evidence Verification)

> Phase 4(Scoring) 완료 후, 보고서 생성(Phase 5) 전에
> 모든 Finding의 file:line 증거를 파일 시스템에서 독립 재확인합니다.
> 이 단계는 할루시네이션(존재하지 않는 코드 참조)을 탐지하고 제거합니다.

```yaml
Evidence_Verification:
  프로토콜: "common/evidence-verification.md 참조"
  
  실행_절차:
    1_추출: |
      모든 Finding에서 file:line 참조를 Evidence_Manifest로 추출한다.
    2_검증: |
      각 참조를 Read/Glob 도구로 파일 시스템에서 직접 확인한다:
      - 파일 존재 여부
      - 해당 라인의 실제 코드가 claim과 일치하는지
      - 증거 분류(Observed/Unverified)의 정확성
    3_조정: |
      검증 실패한 증거를 Finding에서 제거하고,
      나머지 증거로 결론 유지 가능 여부를 판단한다.
      유지 불가한 Finding은 Unsubstantiated로 강등한다.
    4_재산출: |
      증거 조정으로 Finding이 변경되면 Security Score를 재산출한다.

  대량_증거_처리: |
    Finding 15건 이상 또는 증거 50건 이상이면
    인용을 분할 확인하고 Evidence_Manifest로 진행을 보존한다.
    전문가가 추가 자식을 생성하지 않는다. common/evidence-verification.md의 Bulk_Evidence_Check 참조.

  Gate: |
    Phase 5 진입 전 Evidence_Verification_Summary가 존재해야 한다.
    Invalidated 증거가 있으면 해당 Finding 조정이 완료되어야 한다.
```

---
