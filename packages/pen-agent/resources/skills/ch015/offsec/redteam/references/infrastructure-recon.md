> 로드 시점: Phase 0, 공통 정찰 이후 인프라 설정 정찰. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0: 인프라 정찰 (Infrastructure Recon)

공통 정찰에 추가로 인프라/배포 관련 정보를 수집합니다.

```yaml
인프라_정찰:
  컨테이너화:
    methodology: |
      컨테이너 설정 파일을 분석하여 보안 관련 설정을 식별:
      - 베이스 이미지, 사용자 설정, 포트 노출, 볼륨 마운트
      - 시크릿 파일 제외 여부 (.dockerignore)

  IaC_설정:
    methodology: |
      인프라 코드를 분석하여 보안 설정을 식별:
      - 클라우드 리소스 설정, 네트워크 정책, IAM 역할
      - 배포 설정 (serverless, PaaS, container orchestration)

  CI_CD:
    methodology: |
      CI/CD 파이프라인 설정을 분석:
      - 시크릿 주입 방식, 환경 분리, 아티팩트 보안
      - 제3자 Action/플러그인 보안

  시크릿_관리:
    methodology: |
      시크릿 관리 아키텍처를 분석:
      - .env 파일 존재 및 git 추적 여부
      - 시크릿 매니저 사용 여부 및 연동 방식
      - 환경별 분리
      - 레포 내 설정 파일(config.toml, .env.example 등)이 샘플인지 실제인지 구분
    시크릿_매니저_통합:
      methodology: |
        시크릿 매니저(Vault, AWS SSM, GCP Secret Manager 등) 연동이 감지되면
        아래 항목을 추가 분석한다:
      분석_항목:
        인증_방식:
          - "K8s Auth: SA 바운딩 → Vault Role 매핑 — SA annotation, Vault K8s auth config"
          - "AppRole: Role ID/Secret ID 주입 경로 — CI/CD 환경변수 또는 파일"
          - "Token: 정적 토큰 사용 여부 — 하드코딩, 환경변수, 파일"
          - "AWS IAM Auth: EC2/ECS/Lambda 역할 기반 인증"
        정책_범위:
          - "Vault 정책 파일이 레포에 있으면 와일드카드(secret/*, kv/*) 사용 여부 확인"
          - "서비스별 최소 권한 분리: 각 서비스가 자신의 시크릿만 접근하는가"
          - "관리자 정책과 서비스 정책의 분리"
        토큰_수명:
          - "TTL/Max TTL 설정 — 코드 또는 설정에서 확인"
          - "토큰 갱신 로직 존재 여부"
          - "장기 유지 토큰(orphan token, periodic token) 사용 여부"
        Vault_Agent_Sidecar:
          - "Agent 설정의 시크릿 렌더링 경로 및 파일 권한"
          - "캐시 활성화 시 캐시 파일 경로 및 보호"
          - "auto-auth 설정의 sink 파일 보호"
      EKS_Vault_패턴:
        설명: "EKS + Vault K8s Auth는 가장 일반적인 패턴"
        공격_경로:
          - "SA 토큰 탈취 → Vault 인증 → 시크릿 접근 (TA0006)"
          - "SA 바운딩 과도 → 다른 서비스의 Vault 시크릿 교차 접근 (TA0008)"
          - "Vault Agent 캐시/렌더링 파일 → 컨테이너 내 평문 시크릿 잔류 (TA0006)"
          - "CI/CD에서 Vault 토큰 로그 노출 → 인프라 전체 접근 (TA0001)"
        레포_단서:
          - "Go/Python/Node 코드에서 vault 클라이언트 초기화 패턴"
          - "Helm chart의 serviceAccount annotation (vault.hashicorp.com/*)"
          - "deployment YAML의 vault agent injector annotation"
          - "CI/CD workflow의 hashicorp/vault-action 또는 vault CLI 호출"

  레포_외부_인프라:
    methodology: |
      설정 파일이 레포에 없더라도, 코드 내 클라이언트 호출에서
      인프라 아키텍처를 추론한다:
      - Vault 클라이언트 초기화 → 시크릿 매니저 사용 확인
      - K8s 클라이언트/SDK 호출 → EKS/GKE/AKS 사용 추론
      - AWS/GCP SDK 호출 → 클라우드 서비스 사용 추론
      - 이 경우 설정 파일 부재 자체를 Finding으로 보지 않으며,
        코드에서 확인 가능한 범위만 분석한다.

  네트워크:
    methodology: |
      네트워크 설정을 분석:
      - 노출 포트, 서비스 간 통신, 외부 접근점
```

---

