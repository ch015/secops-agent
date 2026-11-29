> 로드 시점: Phase 4, opinion/review 및 consultation 구현 가이드 예외. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 4: Code Exemplification (코드 예시 / 설계 가이드)

### Mode: Opinion

```yaml
목적: "MUST/MUST NOT 의견에 잘못된 코드(❌)와 올바른 코드(✅)를 대비한다"

적용_대상: "코드 구현이 관련된 모든 MUST, MUST NOT 의견"
코드_스택: "Phase 0에서 추론된 기술 스택 기반. 미특정 시 가장 보편적 스택(TypeScript/Node.js) 사용"

Format:
  per_opinion_with_code:
    opinion_ref: "OP-NNN"
    bad_example:
      label: "❌ 위험한 구현"
      code: |
        // 클라이언트 제출 가격을 그대로 결제에 사용
        const amount = req.body.amount;
        await pg.charge({ amount, orderId });
      explanation: "공격자가 요청 body의 amount를 0으로 조작 가능 (CWE-472)"
    good_example:
      label: "✅ 권장 구현"
      code: |
        // 서버사이드에서 주문 DB 기준 금액 조회
        const order = await Order.findById(req.body.orderId);
        const amount = order.calculatedTotal; // 서버 계산 금액
        await pg.charge({ amount, orderId: order.id });
      explanation: "결제 금액은 서버가 계산한 값만 사용. 클라이언트 입력 불신"

주의:
  - "코드 예시는 핵심 로직만. 보일러플레이트, import, 에러 핸들링은 최소화"
  - "SHOULD 의견은 코드 예시 선택적 (복잡한 구현이 필요한 경우만)"
  - "프레임워크 특화 구문보다 로직 패턴을 보여준다"
```

### Mode: Review

```yaml
목적: "Finding에 대한 설계 수준 권고와 아키텍처 가이드를 제공한다"

적용_대상: "CRITICAL, HIGH Finding (MEDIUM은 선택적)"

Format:
  per_finding_with_guide:
    finding_ref: "C-01"
    design_guidance:
      current_state: "현재 설계에서의 Gap 요약"
      target_state: "달성해야 할 보안 상태"
      approach: |
        1. 토큰화 서비스 도입 (PAN → Token 매핑, 별도 PCI 스코프)
        2. DEK/CMK 2-tier envelope encryption 적용
        3. 키 로테이션 자동화 (CMK 365일, DEK 트랜잭션별)
      reference_architecture: "해당 시 아키텍처 다이어그램 텍스트 설명"
      standards_alignment: "PCI DSS 4.0.1 Req 3.5.1, NIST SP 800-57 Part 1"

주의:
  - "소스코드 수준이 아닌 아키텍처/설계 수준 가이드"
  - "구현 선택지가 여러 개면 장단점과 함께 나열"
  - "LOW Finding에는 설계 가이드 불필요 (recommendation으로 충분)"
```

---

