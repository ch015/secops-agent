> 로드 시점: Phase 0-1, 언어/프레임워크/의존성 탐지. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0-1. 기술 스택 탐지

아래는 **대표적 탐지 대상**이며, 프로젝트에 따라 AI가 자율적으로 추가 탐지를 수행합니다.

```yaml
Detection_Methods:
  language:
    method: "의존성 관리 파일(package.json, go.mod, requirements.txt 등)을 스캔하여 주 언어 판별"
    note: "위는 대표 파일이며 Makefile, CMakeLists.txt, mix.exs, build.sbt 등 다른 빌드 시스템도 존재"

  framework:
    method: "설정 파일, import 패턴, 디렉토리 구조로 프레임워크 판별"
    note: "잘 알려진 프레임워크뿐 아니라 커스텀 프레임워크도 인식. 설정 파일 없어도 import 패턴으로 추론"

  auth_provider:
    method: "인증 라이브러리 import, 설정 파일, 환경 변수로 인증 제공자 식별"
    note: "커스텀 인증 구현(자체 JWT, 세션 관리 등)도 식별"

  database:
    method: "ORM/클라이언트 라이브러리 import, 연결 설정, 마이그레이션 파일로 DB 식별"

  deployment:
    method: "배포 설정, Dockerfile, CI/CD 설정으로 배포 환경 판별"
    classification:
      Serverless: "함수 단위 실행, 인스턴스 간 메모리 비공유 → Rate Limit/캐시 아키텍처에 영향"
      Container: "프로세스 단위 실행, 인스턴스 내 메모리 공유 가능"
      Traditional: "단일 서버, 영속적 메모리/파일시스템"

  sca_readiness:
    method: "Lock 파일 존재 여부와 audit 도구 설치 상태를 확인"
    탐지:
      - "Lock 파일: package-lock.json, yarn.lock, go.sum, Cargo.lock 존재 여부"
      - "Audit 도구: npm audit, govulncheck, pip-audit, cargo audit 설치 여부"
      - "Postinstall: package.json scripts 섹션에 preinstall/postinstall 존재 여부"
    output:
      lock_file_present: "true/false"
      audit_tool_available: "도구명 또는 none"
      postinstall_detected: "true/false"

  cloud_platform:
    # P1-2: 클라우드 공격 프리미티브 모듈 로딩 트리거
    method: "IaC/배포 설정/SDK import로 클라우드 플랫폼 식별"
    탐지:
      aws:
        - "terraform 리소스명 `aws_*`, AWS CloudFormation YAML"
        - ".aws/, aws-cli 설정 존재"
        - "`@aws-sdk/*`, boto3, aws-sdk import"
        - "eksctl, aws-load-balancer-controller 설정"
      gcp:
        - "gcloud, `@google-cloud/*`, google-cloud-python import"
        - "terraform `google_*` 리소스"
      azure:
        - "`@azure/*`, azure-identity, azure-storage import"
        - "terraform `azurerm_*` 리소스"
      kubernetes:
        - "helm chart 디렉토리 (Chart.yaml)"
        - "k8s/ 또는 kustomize/ 디렉토리"
        - "Dockerfile + service account 마운트 패턴"
        - "`@kubernetes/client-node`, kubernetes Python client import"
    output:
      cloud_aws_detected: "true/false"
      cloud_gcp_detected: "true/false"
      cloud_azure_detected: "true/false"
      cloud_k8s_detected: "true/false"
    로딩_트리거:
      - "cloud_aws_detected=true → context-loading.md Phase_1 tier2_overlays에서 cloud-aws.md 로드"
      - "cloud_k8s_detected=true → cloud-k8s.md 로드"

  vendor_flags:
    # 벤더/패턴 감지 → 원칙 모듈 로딩 트리거
    method: "SDK import, 환경변수 prefix, config 파일로 벤더/패턴 식별"
    탐지:
      rls_pattern:
        - "Supabase RLS (ALTER TABLE ENABLE ROW LEVEL SECURITY)"
        - "Firebase Rules (firestore.rules, database.rules.json)"
        - "Hasura permissions, Postgres RLS policies"
      oauth_provider:
        - "`@auth0/*`, `@clerk/*`, `aws-sdk/client-cognito-identity-provider` import"
        - "`okta`, `@okta/okta-sdk-nodejs`, Supabase Auth, Firebase Auth import"
      webhook_pattern:
        - "`stripe` webhooks.constructEvent"
        - "인바운드 webhook endpoint (POST 핸들러 + X-*-Signature 헤더 검증 패턴)"
      baas_platform:
        - "`@supabase/supabase-js`, `firebase`, `firebase-admin`, `@aws-amplify/*`"
        - "supabase/ 디렉토리, firebase.json, amplify/ 디렉토리"
    output:
      has_rls: "true/false"
      has_oauth_provider: "true/false"
      has_webhook: "true/false"
      has_baas: "true/false"
    로딩_트리거:
      - "has_rls=true → principles/row-level-security.md 로드"
      - "has_oauth_provider=true → principles/oauth-provider-misconfig.md 로드"
      - "has_webhook=true → principles/webhook-integrity.md 로드"
      - "has_baas=true → principles/baas-trust-boundary.md 로드"

Result_Variables:
  LANG, FRAMEWORK, AUTH, DB, DEPLOY, API_DIR, MIDDLEWARE_FILE, CONFIG_FILE,
  CLOUD_FLAGS (aws/gcp/azure/k8s), VENDOR_FLAGS (supabase/firebase/auth_provider/stripe/generic_webhook)
```

---

