> 로드 시점: Phase 0-2, 활성 기술 레이어 및 도메인 시그널. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0-2. 활성 도메인 판별 (Active Domain Determination)

프로젝트 구조와 설정 파일을 분석하여 아래 도메인 중 활성 상태를 결정합니다.

### Tier 1 기술 레이어 (보편적 — 모든 프로젝트에서 해당 레이어 활성 여부 판별)

각 레이어는 Phase 1 이후 차원별 리뷰의 **"어디를 볼 것인가"** 컨텍스트로 사용됩니다.

```yaml
Layer_Detection:
  Backend:
    detection: "서버 측 API 핸들러, 라우터, 미들웨어가 존재하는가?"
    example_indicators: "API 라우트 디렉토리, 서버 프레임워크 설정, 서버 진입점"

  Frontend:
    detection: "클라이언트 측 렌더링, 컴포넌트, 라우팅이 존재하는가?"
    example_indicators: "프론트엔드 프레임워크 설정, 컴포넌트 디렉토리, 빌드 설정"

  BaaS_DB:
    detection: "BaaS 서비스 또는 직접 DB 접근 구조가 존재하는가?"
    example_indicators: "BaaS 설정 디렉토리, ORM 스키마, 마이그레이션 파일"

  Batch_Worker:
    detection: "배치 처리, 작업 큐, 크론 잡, 백그라운드 워커가 존재하는가?"
    example_indicators: |
      큐 소비자: Bull/BullMQ, Celery, Sidekiq, SQS consumer, RabbitMQ consumer
      크론/스케줄러: cron 설정, node-cron, @Scheduled, APScheduler
      배치 처리: batch/, workers/, jobs/ 디렉토리, Worker 클래스 패턴
      이벤트 처리: Kafka consumer, EventBridge handler, Pub/Sub subscriber

  Web3:
    detection: "블록체인/스마트 컨트랙트 관련 코드가 존재하는가?"
    example_indicators: "스마트 컨트랙트 파일, 블록체인 개발 프레임워크 설정"

  Infra:
    detection: "인프라/배포/CI-CD 설정이 존재하는가?"
    example_indicators: "컨테이너 설정, CI/CD 워크플로우, IaC 파일, 환경 변수 파일"

  Mobile:
    detection: "모바일 앱 프로젝트 구조가 존재하는가?"
    example_indicators: |
      React Native: react-native import, metro.config.js, ios/, android/ 디렉토리
      Flutter: pubspec.yaml (flutter SDK), lib/ 디렉토리, dart 파일
      Expo: app.json/app.config.js (expo 설정), expo-router
      Swift/iOS: .xcodeproj, .xcworkspace, Info.plist, AppDelegate
      Kotlin/Android: build.gradle (android plugin), AndroidManifest.xml
      Capacitor/Ionic: capacitor.config.ts, ionic.config.json
    sub_classification:
      Cross_Platform: "React Native, Flutter, Expo, Capacitor — 공유 코드 + 네이티브 브릿지"
      Native_iOS: "Swift/ObjC — 플랫폼 전용 코드"
      Native_Android: "Kotlin/Java — 플랫폼 전용 코드"

  AI_ML:
    detection: "LLM API 호출, 벡터 DB, 임베딩/추론 파이프라인이 존재하는가?"
    example_indicators: |
      LLM 클라이언트 라이브러리 import (openai, anthropic, langchain, llama-index 등)
      벡터 DB 클라이언트 (pinecone, chromadb, weaviate, pgvector 등)
      프롬프트 템플릿 파일, 시스템 프롬프트 정의
      AI 에이전트 프레임워크 (crewai, autogen, semantic-kernel 등)
      모델 서빙 설정 (vllm, ollama, triton 등)

  NativeClient:
    detection: "네이티브 게임 엔진/C++ 기반 클라이언트 SDK 또는 앱인가?"
    example_indicators: |
      Unreal Engine: .uproject 파일, Build.cs 모듈 정의, UCLASS/UPROPERTY 매크로
      Unity: .csproj + Assembly-CSharp, Assets/ 디렉토리, MonoBehaviour 상속
      C++ 클라이언트: CMakeLists.txt + 네이티브 브릿지(JNI, ObjC++) 코드
      네이티브 브릿지: .mm (ObjC++), JNI_OnLoad, UPL XML 파일
      크로스 컴파일: 단일 코드베이스에서 iOS/Android/Desktop 빌드 설정
    sub_classification:
      Engine:
        Unreal: "Unreal Engine — C++ + Blueprint, UPL 네이티브 브릿지"
        Unity: "Unity — C# + 네이티브 플러그인"
        Custom: "커스텀 C++ 엔진 — 직접 빌드 시스템"
      Platform_Bridge:
        Android_JNI: "JNI 기반 Android 네이티브 브릿지"
        iOS_ObjCpp: "ObjC++ 기반 iOS 네이티브 브릿지"
        Desktop: "데스크톱 전용 (브릿지 불필요)"
    note: |
      Mobile 도메인의 Native_iOS/Native_Android와 구분:
      - Mobile: 순수 모바일 앱 (Swift/Kotlin 주 언어)
      - NativeClient: 게임 엔진/C++ 기반 크로스 플랫폼 클라이언트
      SDK 도메인과 겹칠 수 있으나, NativeClient는 메모리 안전성,
      플랫폼 브릿지, 빌드 설정 등 네이티브 고유 보안 관점을 추가한다.

  SDK:
    detection: "이 프로젝트가 외부 개발자에게 배포되는 라이브러리/SDK인가?"
    example_indicators: |
      Node/TS: package.json에 main, module, types, exports 필드 (라이브러리 배포 구조)
      Java/Kotlin: build.gradle에 maven-publish 또는 library 플러그인
      iOS: .podspec 파일, Package.swift (SPM), .xcframework 빌드 설정
      Android: build.gradle에 com.android.library 플러그인, .aar 출력
      Python: setup.py, pyproject.toml에 [project] 또는 setuptools 설정
      Go: 독립 실행 main 패키지 없이 패키지만 제공
      공통: standalone 서버/앱 진입점 없음, example/ 또는 sample/ 디렉토리,
            README에 Installation / Getting Started / Usage 섹션,
            API reference 문서 생성 설정 (typedoc, javadoc, dokka, swiftdoc 등)
    sub_classification:
      Platform:
        Client_Web: "브라우저 환경 SDK (npm, CDN)"
        Client_iOS: "iOS 네이티브 SDK (CocoaPods, SPM, Carthage)"
        Client_Android: "Android 네이티브 SDK (Maven, Gradle)"
        Client_Cross: "크로스 플랫폼 SDK (React Native, Flutter 플러그인)"
        Server_Side: "서버 환경 SDK (npm, pip, Maven)"
        Embedded: "임베디드/IoT SDK"
      Distribution:
        Package_Registry: "npm, Maven Central, CocoaPods, PyPI, pub.dev, crates.io"
        Direct: "GitHub Release, 직접 배포 (.framework, .aar, .whl)"
        CDN: "CDN 스크립트 태그 (<script src>)"
      Type:
        Client_SDK: "클라이언트 앱에서 백엔드와 통신하는 SDK"
        Server_SDK: "서버에서 외부 서비스와 통신하는 SDK"
        Utility_SDK: "통신 없이 로컬 기능 제공하는 유틸리티 라이브러리"
```

### Tier 2 서비스 도메인 시그널 (오버레이 — 해당 프로젝트에만)

Tier 1 레이어 감지 후, 서비스 도메인 시그널을 추가 감지하여 Tier 2 오버레이 로딩 여부를 결정합니다.
`knowledge-base/tier2-overlays/registry.yaml`의 signal 패턴과 매칭합니다.

```yaml
Tier2_Signal_Detection:
  Web3:
    signals: [solidity, ethers.js, web3.js, viem, hardhat, foundry, truffle, smart contract]
    overlay: web3.md (auto)
    sub_signals:
      wallet: [KMS, HSM, key derivation, MPC, threshold, custodial]
      overlay: web3-wallet.md (conditional)

  Payment:
    signals: [stripe, payment gateway, checkout, PG, settlement, refund, invoice]
    overlay: payment.md (auto)

  Commerce:
    signals: [cart, order, product catalog, inventory, coupon, discount, SKU]
    overlay: commerce.md (auto)

  AI_Agent:
    signals: [langchain, openai, anthropic, embedding, vector DB, RAG, agent framework]
    overlay: ai-agent.md (auto)

  Cloud:
    signals: [terraform, cloudformation, IAM, aws_*, gcloud, azurerm_*]
    overlay: cloud.md (auto)
    sub_signals:
      aws: [aws_*, @aws-sdk/*, eksctl, .aws/]
      overlay: cloud-aws.md (conditional)
      k8s: [helm, kustomize, kubectl, Chart.yaml, k8s/]
      overlay: cloud-k8s.md (conditional)

  TEE:
    signals: [SGX, TrustZone, enclave, TEE, secure world]
    overlay: tee-enclave.md (conditional)

  Domain_Gap_Audit: |
    ⚠️ Tier 1 레이어에서 도메인 시그널이 감지되었으나 registry.yaml 조건 미충족으로
    Tier 2 오버레이가 비활성화된 경우, Domain Gap 경고를 발행한다.
    이 경고는 FP-006(도메인 감지 O + 도메인 지식 비활성화 시 확증편향)을 방지한다.
    예: Web3 키워드가 코드에 존재하나 smart contract 파일이 없는 경우
    → "Web3 시그널 감지, web3.md 비활성화 — 일반 차원 체크만 적용됨" 경고.
```

---

