> 로드 시점: Phase 0, 입력/모드/도메인/관할 및 revision 확인. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0: Input Normalization (입력 정규화)

```yaml
목적: "입력 유형을 판별하고 모드·도메인·관할·차원을 정규화된 context 구조체로 추출한다"

Step_0_0_입력_유형_판별:
  판별_기준:
    document: "파일 경로, Confluence URL, 또는 구조화된 설계 문서 텍스트"
    question: "문서 없이 질문·구현 의도·상황 설명만 입력"
  모드_결정:
    document_입력: "opinion (기본) 또는 review (--mode로 지정)"
    question_입력: "consultation (자동 전환)"
    명시적_override: "--mode consultation으로 강제 가능"
  consultation_패턴_분류:
    구현_가이드:
      시그널: "만들다, 구현, 개발, 추가, 적용"
      예시: "로그인 만들어야 하는데 뭐 조심해야 해?"
      Phase_Map: [Phase_0, Phase_2, Phase_3, Phase_4]
    Finding_트리아지:
      시그널: "지적, 취약점, 감사, 진단 결과, 고쳐야, 수정해야"
      예시: "감사에서 암호화 안 돼 있다고 지적받았는데 큰일이야?"
      Phase_Map: [Phase_0, Phase_2, Phase_3]
    비교_판단:
      시그널: "vs, 비교, 뭐가 나아, 차이, 중에"
      예시: "JWT랑 세션 중에 뭐가 안전해?"
      Phase_Map: [Phase_0, Phase_2, Phase_3]
    컴플라이언스_체크:
      시그널: "출시, 인증, 빠진, 누락, 체크리스트, 준비"
      예시: "다음 주 출시인데 결제 보안 빠진 거 없나?"
      Phase_Map: [Phase_0, Phase_1, Phase_2, Phase_3]
    인시던트_판단:
      시그널: "유출, 사고, 노출, 신고, 해킹"
      예시: "개인정보 유출된 것 같은데 신고해야 해?"
      Phase_Map: [Phase_0, Phase_2, Phase_3]
    보상_제어_정당화:
      시그널: "대체, 대신, 못 하는데, 다른 방법, 보완"
      예시: "WAF 못 다는데 다른 방법으로 대체해도 돼?"
      Phase_Map: [Phase_0, Phase_2, Phase_3]
      추가_로드: "skills/ch015/common/compensating-control.md"
    규정_간_갭:
      시그널: "인증 추가, 갭, 차이점, 전환, 추가로"
      예시: "ISMS 있는데 PCI DSS 추가로 받으려면 뭐가 더 필요해?"
      Phase_Map: [Phase_0, Phase_2, Phase_3]
    default: "시그널 매칭 실패 시 구현_가이드로 분류"

Step_0_1_입력_처리:
  document_모드:
    파일_경로: "Read 도구로 파일 내용 로드 (md, pdf 지원)"
    Confluence_URL: "WebFetch로 페이지 본문 추출"
    인라인_텍스트: "사용자 메시지에서 직접 추출"
    복수_입력: "각 입력을 순차 로드 후 병합. 섹션 경계 보존"
  consultation_모드:
    질문_파싱: "질문 텍스트에서 주제·의도·맥락 키워드 추출"
    컨텍스트_보충:
      원칙: "부족한 정보만 최대 2개 질문으로 보충. 비전문가 언어 사용"
      질문_예시:
        도메인: "결제 관련 서비스예요, 아니면 일반 웹서비스예요?"
        관할: "서비스 대상이 한국이에요, 해외도 포함이에요?"
        스택: "웹서비스예요, 앱이에요?"
        규모: "사용자가 대략 얼마나 되나요?"
      금지: "보안 전문 용어로 질문 (도메인, 관할, 차원 등)"
      판단: "질문에서 추론 가능하면 질문하지 않고 진행. 추론 근거 명시"

Step_0_2_문서_구조_파악:
  적용: "document 모드에서만 실행. consultation 모드에서는 스킵"
  추출_대상:
    - "문서 유형 식별 (PRD, 설계서, API 명세, 아키텍처 문서, 기능 명세)"
    - "섹션 목차 추출 — 의견 생성 시 섹션 단위로 대응"
    - "핵심 기능 목록 (e.g., 결제, 인증, 지갑, 관리자)"
    - "데이터 유형 (PII, 카드 정보, 암호화폐 주소, 세션 등)"
    - "사용자 유형 (일반 사용자, 판매자, 관리자, API 클라이언트)"
    - "외부 연동 (PG, 블록체인 노드, KYC 제공자, 세금 API 등)"
    - "배포 환경 힌트 (클라우드, 리전, 규모)"

Step_0_3_기술_스택_추론:
  방법: "문서 내 기술 언급, 아키텍처 다이어그램, API 명세에서 추론"
  consultation_모드: "질문 텍스트 + 보충 질문 답변에서 추론. 미특정 시 TypeScript/Node.js 가정"
  추론_대상:
    - "언어/프레임워크 (문서에 명시되지 않으면 '미특정'으로 남김)"
    - "인프라 (AWS/GCP/Azure, K8s, 서버리스 등)"
    - "데이터베이스 유형"
    - "인증/인가 아키텍처 (JWT, OAuth, SAML 등)"
  주의: "추론된 스택은 문서 근거와 함께 명시. 근거 없는 추론 금지"

Step_0_4_도메인_감지:
  method: "tier2-overlays/registry.yaml의 시그널 패턴을 문서/질문 텍스트에 자연어 매칭"
  주의: "코드 import가 아닌 PRD/질문 키워드 매칭 — '결제', '지갑', '토큰', 'API 키' 등"
  override: "--domain 옵션이 있으면 자동 감지 대신 강제 적용"
  Loading_Rule: "registry.yaml만 Read. 오버레이 파일은 Phase 1에서 조건부 로드"

Step_0_5_관할_감지:
  signals:
    - "서비스 대상 국가/지역 언급"
    - "법인 소재지"
    - "데이터 저장 위치"
    - "사용자 거주 국가"
  default: "global (다중 관할 가정)"
  override: "--jurisdiction 옵션이 있으면 강제 적용"

Step_0_6_차원_감지:
  적용: "consultation 모드에서 실행. document 모드는 Phase 1에서 전수 분석"
  method: "질문 키워드에서 관련 차원(A1-A8) 추출"
  매핑:
    A1_인증: "로그인, 인증, 비밀번호, MFA, 세션, 토큰"
    A2_인가: "권한, 접근 제어, 역할, 관리자, 승인"
    A3_데이터흐름: "암호화, 전송, 저장, 개인정보, 마스킹"
    A4_입출력경계: "입력, 검증, 업로드, XSS, 인젝션"
    A5_시크릿관리: "API 키, 시크릿, 인증서, 환경변수, 키관리"
    A6_외부통합: "외부 API, SDK, 서드파티, 라이브러리"
    A7_에러관찰: "로그, 에러, 모니터링, 알림"
    A8_리소스가용: "Rate Limit, DDoS, 가용성, 성능"
  default: "매칭 차원 없으면 질문 맥락에서 가장 관련 높은 2-3개 선택"

Output:
  context:
    input_type: "document | question"
    mode: "opinion | review | consultation"
    consultation_pattern: "구현_가이드 | Finding_트리아지 | 비교_판단 | 컴플라이언스_체크 | 인시던트_판단 | 보상_제어_정당화 | 규정_간_갭 (consultation 모드만)"
    phase_map: "[실행할 Phase 목록]"
    document_type: "PRD|설계서|API 명세|... (document 모드만)"
    sections: ["섹션1: 제목", ...]
    project: "프로젝트명"
    description: "1줄 요약"
    features: ["기능1", "기능2", ...]
    data_types: ["PII", "카드 정보", ...]
    user_types: ["일반", "관리자", ...]
    integrations: ["PG", "블록체인", ...]
    inferred_stack:
      languages: ["TypeScript", ...]
      infra: ["AWS", "K8s", ...]
      auth: "JWT + OAuth2"
    domains: ["payment", "web3", ...]
    jurisdiction: "uae|kr|eu|global|..."
    dimensions: ["A1", "A2", ...]
```

---

