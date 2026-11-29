> 로드 시점: Phase 0-3.5, 자산 식별 및 Asset Register. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0-3.5. Asset Identification (자산 식별)

프로젝트의 핵심 보호 대상을 코드에서 식별하고 가치를 평가합니다.

```yaml
Asset_Identification:
  methodology: |
    코드 구조와 DB 스키마에서 비즈니스 엔티티를 추출하여
    보안 분석의 비즈니스 컨텍스트를 제공한다.
    ⚠️ 분석 깊이를 조절하지 않는다 — 모든 차원은 동일 깊이로 분석.
    자산 가치는 Finding에 태그되어 우선순위와 비즈니스 영향 판단에 사용.

  탐지_대상:
    Financial_Assets: "결제, 잔액, 포인트, 토큰, 지갑, 거래 관련 엔티티"
    User_Accounts: "인증, 세션, 프로필, 역할/권한 관련 엔티티"
    PII: "개인식별정보 — 이름, 이메일, 전화, 주소, 주민번호 등"
    Secrets: "API 키, 서명 키, 암호화 키, 자격증명"
    Business_Logic: "핵심 비즈니스 규칙을 구현하는 서비스/함수"
    Content: "사용자 생성 콘텐츠, 지적재산, 설정"

  가치_등급:
    CROWN_JEWEL: "침해 시 사업 존속 위협 (예: 결제 키, 전체 사용자 DB, 서명 키)"
    HIGH: "침해 시 중대한 비즈니스 손실 (예: 개별 계정, PII, 거래 기록)"
    MEDIUM: "침해 시 제한적 손실 (예: 비핵심 설정, 공개 콘텐츠 메타데이터)"
    LOW: "침해 시 최소 영향 (예: UI 설정, 캐시 데이터)"

  output: |
    Asset_Register:
      - entity: "엔티티명"
        type: "Financial | Account | PII | Secret | Logic | Content"
        value: "CROWN_JEWEL | HIGH | MEDIUM | LOW"
        location: "주요 코드 위치 (file:line 또는 디렉토리)"
        cia_impact:
          confidentiality: "유출 시 영향"
          integrity: "변조 시 영향"
          availability: "접근 불가 시 영향"
```

---

