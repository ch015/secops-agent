> 로드 시점: Phase 0, 독립 Unit과 통신 경계 결정. [진입점](../parallel-analysis.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0: 분석 단위 분해 (Unit Decomposition)

프로젝트 구조를 분석하여 독립 분석 단위로 분해합니다.

```yaml
Unit_Detection:
  자동_분해_기준:
    디렉토리_구조: |
      프로젝트 루트에서 독립 빌드/배포 가능한 디렉토리를 식별한다.
      대표 패턴:
      - monorepo: packages/*, apps/*, services/*
      - 전통적: frontend/, backend/, api/, infra/
      - SDK 다중: sdk-ios/, sdk-android/, sdk-unity/, sdk-unreal/
      - 마이크로서비스: services/auth/, services/payment/, services/notification/

    의존성_그래프: |
      각 디렉토리의 의존성 파일(package.json, go.mod, requirements.txt 등)을
      분석하여 독립 빌드 단위를 확인한다.

    통신_경계: |
      HTTP 클라이언트/서버, gRPC, 메시지 큐, 공유 DB 접근 등
      컴포넌트 간 통신 경계를 식별한다.
      이 경계가 교차 검증의 핵심 대상이 된다.

  Unit_Types:
    frontend: "클라이언트 측 코드 (웹, 모바일, 데스크톱)"
    backend: "서버 측 API/비즈니스 로직"
    api_gateway: "API 게이트웨이/BFF/프록시"
    infra: "IaC, CI/CD, 배포 설정"
    sdk: "외부 배포 SDK/라이브러리 (인스턴스별 분리)"
    shared_lib: "내부 공유 라이브러리"
    worker: "백그라운드 잡/큐 컨슈머"
    database: "DB 스키마/마이그레이션/RLS 정책"

  수동_지정:
    설명: |
      자동 분해가 부정확하거나 사용자가 원하는 분석 단위가 있으면
      --units 옵션으로 명시적으로 지정할 수 있다.
    예시:
      - "--units frontend:src/web,backend:src/api,infra:deploy/"
      - "--units sdk-ios:platforms/ios,sdk-android:platforms/android"

  출력:
    unit_manifest:
      format: |
        ┌─────────────────────────────────────────────────────┐
        │ ANALYSIS UNIT MANIFEST                               │
        ├──────────┬────────────┬──────────────────────────────┤
        │ Unit ID  │ Type       │ Path                         │
        ├──────────┼────────────┼──────────────────────────────┤
        │ U1       │ frontend   │ packages/web/                │
        │ U2       │ backend    │ packages/api/                │
        │ U3       │ infra      │ deploy/                      │
        └──────────┴────────────┴──────────────────────────────┘

        Communication Boundaries:
        │ U1 → U2  │ HTTP REST (fetch → /api/*)               │
        │ U2 → U3  │ Env vars (Vault injection)               │
```

---

