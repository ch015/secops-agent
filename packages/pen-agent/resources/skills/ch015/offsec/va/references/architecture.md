> 로드 시점: Phase 1 진입 및 2~3 확장 모듈 선택. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase 1: 보안 아키텍처 차원 리뷰 (8 Dimensions)

### 도메인별 체크리스트

활성 도메인에 따라 아래 체크리스트를 추가 로드합니다:

```yaml
Checklists:
  Backend_API: "offsec/va/checklists/api.yaml → API 엔드포인트 보안 점검"
  Web_Application: "offsec/va/checklists/web-app.yaml → 웹 앱 클라이언트 보안 점검"
  Database_Layer: "offsec/va/checklists/db-layer.yaml → DB 접근 계층 보안 점검"
  Native_Client: "offsec/va/checklists/native-client.yaml → 네이티브 클라이언트/게임 SDK 보안 점검"
  Loading_Rule: |
    Phase 0에서 탐지된 활성 도메인에 해당하는 체크리스트만 로드한다.
    - Backend 도메인 활성 → api.yaml 로드
    - Frontend 도메인 활성 → web-app.yaml 로드
    - BaaS/DB 도메인 활성 → db-layer.yaml 로드
    - NativeClient 도메인 활성 → native-client.yaml 로드
      (Unreal/Unity/C++ SDK, iOS/Android 네이티브 앱)
    체크리스트 항목은 각 차원(A1-A8)의 Review Perspective를 보완한다.
```

**각 차원은 모든 활성 도메인에 걸쳐 리뷰됩니다.**
도메인은 "어디를 볼 것인가" 컨텍스트이며, 조직 원리가 아닙니다.

각 차원의 구조:
- **Core Architecture Questions**: 이 차원의 근본 질문
- **Review Perspectives**: 도메인별 무엇을 어떻게 리뷰할지
- **Representative Anti-Patterns**: 구조적 이슈의 대표 예시 (이에 한정되지 않음)
- **Representative Healthy Patterns**: 건전한 구현의 참조 모델 (이에 한정되지 않음)

### 차원 모듈 (dimensions/)

```yaml
Dimension_Modules:
  # Tier 1 차원 파일 — knowledge-base/tier1-dimensions/ 에 위치
  # 각 차원에 Backend, Frontend, BaaS_DB, Batch_Worker, LLM_AI, SDK, Mobile, Infra 레이어 포함
  A1: knowledge-base/tier1-dimensions/a1-auth.md       # 인증 아키텍처
  A2: knowledge-base/tier1-dimensions/a2-authz.md      # 인가 아키텍처
  A3: knowledge-base/tier1-dimensions/a3-dataflow.md   # 데이터 흐름과 신뢰 경계
  A4: knowledge-base/tier1-dimensions/a4-io.md         # 입출력 경계
  A5: knowledge-base/tier1-dimensions/a5-secret.md     # 시크릿 및 설정 관리
  A6: knowledge-base/tier1-dimensions/a6-deps.md       # 의존성 및 외부 통합
  A7: knowledge-base/tier1-dimensions/a7-error.md      # 에러 처리 및 관찰 가능성
  A8: knowledge-base/tier1-dimensions/a8-resource.md   # 리소스 소비 및 가용성 제어

  # Tier 2 오버레이 — knowledge-base/tier2-overlays/ 에 위치
  # registry.yaml 매칭 시 해당 도메인 오버레이를 추가 로드
  Tier2_Registry: knowledge-base/tier2-overlays/registry.yaml

Loading_Strategy:
  full_audit: "전체 차원 로드 (A1~A8)"
  compliance_check: "차원 로드 불필요 — Finding 위치 기반 코드 확인"
  daily_diff: "변경 파일이 속한 차원만 선택 로드"
  targeted: "지정 차원만 로드 (예: --focus A1,A2)"

Staged_Loading: |
  ⚠️ 모든 모듈을 세션 시작 시 한 번에 로드하지 않는다.
  common/context-loading.md의 Loading_Manifest에 따라
  Phase 진입 시점에 해당 Phase의 모듈만 선택적으로 Read한다.
  완료된 Phase의 원문을 불필요하게 재로딩하지 않고 결과(Finding)는 역할 소유 산출물에 남긴다.
  실제 컨텍스트 삭제나 압축 후 보존을 보장하지 않는다. 재개 시 코어와 현재 단계 참조를 다시 읽는다.
  이를 통해 컨텍스트 윈도우를 프로젝트 코드 분석에 집중시킨다.
```

---

## Phase 2~3: 확장 분석 모듈

```yaml
Extended_Modules:
  Phase_2: deep-analysis.md       # 원칙 기반 심층 분석
  Phase_3: compliance.md          # 보안 표준 준수 점검 (OWASP, NIST)
  Phase_5R: regulatory.md         # 규제 영향 참조 (Finding 기반 매핑)

Depth_Trigger_Sweep: |
  ⚠️ 기저 패스(Phase 1)는 종료 전 각 depth 모듈 트리거에 yes/no/maybe를 명시적으로 답한다.
  대상 트리거: depth/{injection, ssrf, access-control, crypto-misuse, data-flow}.md 의 Trigger.
  - yes 또는 maybe(불확실 포함) → 해당 depth 모듈을 Read하여 정밀 변종을 점검한다:
    DNS-rebinding/302-follow SSRF, alg=none·kid/jku JWT, blind/gadget-chain 역직렬화,
    TOCTOU, 2차(stored) injection 등. "불확실"도 반드시 로드한다.
  - no → 트리거 요소 부재 사유를 1줄 기록. 침묵 스킵 금지.
  근거: depth 모듈이 "후보 감지 시에만" 로드되면 기저 패스가 놓친 클래스는 정밀 방법론이
  아예 가동되지 않아 미세 변종을 통째로 놓친다(recall funnel).
```

---

