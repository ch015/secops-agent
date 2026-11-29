> 로드 시점: 검증 완료 후 Phase 0 → Phase 1 브릿지. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Context Binding: Phase 0 → Phase 1 Bridge

Phase 0에서 탐지된 환경 변수와 도메인 정보는 Phase 1의 아키텍처 판단에 직접 영향을 미칩니다.

```yaml
Binding_Rules:
  DEPLOY_Cross_Judgment:
    description: |
      Phase 0에서 탐지된 배포 환경(DEPLOY)은 Phase 1 모든 차원의
      보안 메커니즘 적합성 판단에 교차 적용됩니다.

    principle: |
      "보안 메커니즘이 배포 환경의 특성과 호환되는가?"
      동일한 코드라도 배포 환경에 따라 안전/위험 판정이 달라질 수 있습니다.

    examples:
      - "인메모리 상태(Map, 전역 변수)에 의존하는 보안 메커니즘이 있는가?"
      - "해당 상태가 배포 환경에서 인스턴스 간 공유/영속되는가?"
      - "Serverless에서 인메모리 상태를 공유 스토리지(Redis, DB 등)로 이전해야 하는가?"

  Domain_Traversal:
    description: |
      각 아키텍처 차원 분석 시 모든 활성 도메인을 순회합니다.
      도메인은 "어디를 볼 것인가" 컨텍스트일 뿐, 조직 원리가 아닙니다.

  Domain_Knowledge_Injection:
    description: |
      활성 도메인에 대응하는 Tier 2 오버레이 파일이 knowledge-base/tier2-overlays/에
      존재하는 경우, Phase 1~2 분석에 해당 체크리스트를 추가 적용합니다.
    mechanism: |
      1. Phase 0에서 Tier 1 레이어 + Tier 2 서비스 도메인 시그널이 결정되면
         knowledge-base/tier2-overlays/registry.yaml을 참조한다.
      2. registry.yaml의 signal 패턴과 매칭되는 오버레이를 로드한다.
         - auto: 도메인 시그널 감지 즉시 로드
         - conditional: 세부 시그널 매칭 시에만 로드
      3. 매칭된 오버레이의 8차원 체크를 Phase 1 해당 차원과
         Phase 2 심층 분석에 추가 질문으로 주입한다.
    available_overlays:
      auto:
        - "web3.md — Web3 공통 (DeFi, Wallet, DEX, DAO, NFT)"
        - "payment.md — 결제 플랫폼 (PG, 정산, 환불, FDS)"
        - "sdk.md — SDK 전 플랫폼 (JS/Android/iOS/Unity/Unreal)"
        - "ai-agent.md — AI/Agent 플랫폼 (LLM, RAG, 도구 호출)"
        - "commerce.md — 커머스 (상품/재고/카트/주문)"
        - "cloud.md — 클라우드 공통 (IAM, 네트워크, 시크릿)"
      conditional:
        - "web3-wallet.md — 임베디드 월렛 (KMS/HSM/MPC 감지 시)"
        - "cloud-aws.md — AWS 특화 (AWS 리소스 감지 시)"
        - "cloud-k8s.md — Kubernetes 특화 (K8s 매니페스트 감지 시)"
        - "tee-enclave.md — TEE/Enclave (SGX/TrustZone 감지 시)"
    note: |
      Tier 2 오버레이는 Tier 1 차원의 방법론과 원칙을 변경하지 않는다.
      해당 도메인에 특화된 추가 질문만 주입한다.
      도메인 시그널 감지 O + 오버레이 비활성화 시 Domain Gap 경고를 발행한다 (FP-006).
```

---

