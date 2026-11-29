# pen-agent domain package

`@isekai/pen-agent`는 로컬 code-pentester의 CH015 방법론과 참조자료를 독립 실행기에서 로드하는 10개 스킬을 제공합니다.

- `skills/`: 호스트 진입점. `pen-agent` 접두어로 기존 전역 CH015 스킬과 구분합니다.
- `resources/`: 원본 디렉터리 관계를 보존한 지침·지식베이스·템플릿·문서 스냅샷.
- `runtime.md`: 호스트 도구 매핑과 원본 호스트 기능의 지원 범위.
- `scripts/scan-scope.mjs`: 원본 manifest의 범위 필드를 재사용하는 파일 목록·해시 스냅샷. `static-scan.mjs --manifest`가 실제 처리 경로와 대조하며, 제외와 미분석을 구분한다. 적응에 사용한 원본은 `scripts/scope-provenance.json`에 기록한다.
- `agents.ts`: 호스트와 분리된 역할 `va-auditor`/`verifier`/`pentester`/`reporter` 정의. `plugin.ts`가 독립 실행 계약을 주입하고 등록한다. CISO/OffSec-Lead 오케스트레이션은 선택 스킬 `pen-agent`의 플레이북으로 부모 세션이 수행한다.
- `provenance.json`: 원본 작업 트리 기준 커밋, 수정 목록, 복사한 파일별 SHA-256.

원본 기준 커밋은 `5d2ac272e56092401747a21880017bb3781fd34c`이며 미커밋 수정도 실제 파일 내용대로 포함했습니다. 최초 로컬 스냅샷 358개의 출처와 해시는 그대로 보존합니다. 이 중 과거 진단 산출물인 `resources/knowledge-base/engagements/`의 138개는 로컬에만 보존하고 Git에서는 제외하므로, 저장소에는 참조 파일 220개를 포함합니다. 무결성 검증은 배포 참조 파일을 모두 확인하고, 제외한 산출물도 로컬에 있으면 기존 해시를 확인합니다. 원본 MIT 고지는 `resources/LICENSE`에 보존했습니다.

이 패키지는 스킬/참조자료와 선택 가능한 보안 분석 역할, 호스트용 범위·정적 스캔 어댑터를 제공합니다. 원본 전체 실행 코드, Codex/Claude 훅, root broker, DB 원장, tree-sitter AST 실행기, MCP 서비스 및 발행 게이트는 포함하지 않습니다. 공통 위임을 원본 워크플로의 정식 완료로 간주하지 않습니다.

사용 예: `/skill:pen-agent-va /절대/대상/경로` 또는 `/skill:pen-agent-feedback /절대/문서/경로`.
