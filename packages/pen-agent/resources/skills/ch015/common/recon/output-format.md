> 로드 시점: 정찰 결과 기록 시, 검증 결과와 함께 저장. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## 정찰 결과 출력 포맷

```
┌─────────────────────────────────────────────────────────────┐
│ PROJECT DISCOVERY REPORT                                    │
├─────────────────────────────────────────────────────────────┤
│ Language:   {LANG}                                          │
│ Framework:  {FRAMEWORK}                                     │
│ Auth:       {AUTH}                                           │
│ DB:         {DB}                                             │
│ Deployment: {DEPLOY}                                        │
│ Active Domains: Backend ☐/☑  Frontend ☐/☑  BaaS/DB ☐/☑    │
│                 Web3 ☐/☑    Infra ☐/☑                      │
│                 Mobile ☐/☑  AI/ML ☐/☑    SDK ☐/☑           │
│                 NativeClient ☐/☑                            │
│ Level:      [basic / standard / regulated]                  │
│ Domain KB:  [로드된 도메인 지식 파일 목록 또는 "none"]       │
├─────────────────────────────────────────────────────────────┤
│ API Count:   [엔드포인트 수]                                │
│ Env Vars:    [환경 변수 수 / 민감 변수 후보 수]              │
│ Entry Points: [인증 필요: X / 비인증: Y]                    │
│ Data Stores:  [저장소 수]                                   │
│ External Services: [외부 서비스 수]                         │
├─────────────────────────────────────────────────────────────┤
│ Auth Topology:                                              │
│   Middleware Chain: [미들웨어 실행 순서]                      │
│   Protected Routes: [인증 적용 경로 수]                      │
│   Unprotected:      [인증 미적용 경로 수]                    │
│   Opt-out:          [명시적 제외 경로 수] ← A1 검토 후보     │
│   Fallback:         [인증 실패 시 동작]                      │
├─────────────────────────────────────────────────────────────┤
│ Shared State:                                               │
│   Stores: [저장소 수]                                       │
│   Concurrency Candidates: [동시 접근 후보 수]                │
│   Cache-DB Pairs: [캐시-DB 쌍 수]                           │
├─────────────────────────────────────────────────────────────┤
│ Asset Register:                                             │
│   CROWN_JEWEL: [수]  HIGH: [수]  MEDIUM: [수]  LOW: [수]   │
│   Top Assets: [상위 자산명 나열]                             │
├─────────────────────────────────────────────────────────────┤
│ SDK Info (SDK 도메인 활성 시):                               │
│   Platform:     [Client_Web / Client_iOS / ...]             │
│   Distribution: [npm / Maven / CocoaPods / ...]             │
│   Type:         [Client SDK / Server SDK / Utility]         │
│   Public API:   [exported 클래스/함수 수]                    │
│   Lifecycle:    [init → configure → use → teardown]         │
│   Backend Comm: [엔드포인트 수 / 프로토콜]                   │
│   Local Storage:[저장 항목 수 / 암호화 여부]                  │
└─────────────────────────────────────────────────────────────┘

## Attack Surface Map
| Protocol | Operation | Auth | Notes |
|----------|-----------|------|-------|
| ...      | ...       | ...  | ...   |

## Active Domain Summary
| Domain | Status | Key Components |
|--------|--------|----------------|
| ...    | ...    | ...            |

## Auth Topology
| Layer | Middleware | Applied To | Notes |
|-------|-----------|------------|-------|
| ...   | ...       | ...        | ...   |

## Shared State Map
| Store | Writers | Readers | Concurrency | Cache-DB |
|-------|---------|---------|-------------|----------|
| ...   | ...     | ...     | ...         | ...      |

## Asset Register
| Entity | Type | Value | Location |
|--------|------|-------|----------|
| ...    | ...  | ...   | ...      |

[컴포넌트별 디렉토리 트리]
```

---

