> 로드 시점: Phase 0-2.5, 프로젝트 레벨 판별. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0-2.5. 프로젝트 레벨 판별 (Project Level Determination)

Phase 0-2에서 탐지된 활성 도메인과 기술 스택을 기반으로 프로젝트 레벨을 자동 판별합니다.

```yaml
Level_Determination:
  regulated:
    description: "금융/의료/규제 산업 — OWASP Top 10 + API Top 10 + Secure Coding + NIST 800-53"
    criteria:
      - "Web3 도메인 활성 (가상자산/지갑/서명/스마트 컨트랙트)"
      - "금융 거래 처리 코드 존재 (결제, 정산, 출금, 자산 이전)"
      - "TEE/Enclave/HSM 관련 코드 존재"
      - "KMS/키 관리/암호화 키 라이프사이클 관련 코드 존재"
      - "의료 데이터(PHI) 처리 코드 존재"
      - "사용자에게 --level regulated가 명시된 경우"
    match: "1개 이상 해당 시 regulated"

  standard:
    description: "BaaS/API 기반 서비스 — OWASP Top 10 + API Top 10 + Secure Coding"
    criteria:
      - "BaaS/DB 도메인 활성 (Supabase, Firebase 등 직접 DB 접근)"
      - "Backend 도메인에서 API 엔드포인트 5개 이상"
      - "AI/ML 도메인 활성 (LLM API 호출, 벡터 DB)"
      - "SDK 도메인 활성 (외부 개발자 대상 라이브러리)"
      - "멀티테넌시 구조 존재"
      - "사용자에게 --level standard가 명시된 경우"
    match: "1개 이상 해당 시 standard (regulated 미해당 시)"

  basic:
    description: "일반 웹/모바일 앱 — OWASP Top 10 중심"
    criteria:
      - "위 두 레벨의 조건에 해당하지 않는 모든 프로젝트"
    match: "기본값"

  override: |
    사용자가 --level 옵션으로 강제 지정한 경우 자동 판별을 무시하고
    지정된 레벨을 적용한다. 자동 판별 결과와 불일치 시 로그에 기록한다.
```

---

