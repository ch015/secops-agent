# Tier 2 Overlay: NativeClient (데스크탑/게임 클라이언트)

> 네이티브 데스크탑 앱, 게임 엔진 클라이언트, C/C++/Rust 기반 크로스 플랫폼 소프트웨어에 적용.
> Tauri, Electron, Unreal Engine, Unity, Qt/GTK, 커스텀 C++ 앱 등.

---

## A1 인증 (Authentication)

```yaml
IPC_Auth_Boundary:
  question: "IPC/커맨드 핸들러에 인증/인가 검증이 있는가?"
  trace: |
    1. Tauri command / Electron ipcMain handler가 호출자를 검증하는가?
    2. WebView → Native 브릿지에서 origin 검증이 있는가?
    3. 플러그인/확장이 특권 API를 무인증으로 호출할 수 없는가?

Local_Auth_Storage:
  question: "로컬 인증 정보가 안전하게 저장되는가?"
  trace: |
    1. 토큰/세션이 OS 키체인/Credential Manager에 저장되는가? (평문 파일 아닌지)
    2. 자동 로그인 자격증명이 메모리에서 적시에 삭제되는가?
    3. 앱 종료 시 민감 메모리가 제로화되는가?
```

## A3 데이터 플로우 (Data Flow)

```yaml
File_Parser_Trust:
  question: "외부 파일 파싱 시 입력을 신뢰하지 않는가?"
  trace: |
    1. 사용자가 드래그-드롭/파일 열기로 제공한 파일의 헤더/크기/형식을 검증하는가?
    2. 파서가 malformed 입력에 대해 안전하게 실패하는가 (OOB read/write 없이)?
    3. 메모리 할당 크기가 파일 내 크기 필드를 무조건 신뢰하지 않는가?
    4. 재귀적 구조(nested ZIP, XML entity expansion)에 깊이 제한이 있는가?

IPC_Data_Serialization:
  question: "IPC 메시지 역직렬화가 안전한가?"
  trace: |
    1. 직렬화 포맷(JSON, protobuf, custom binary)의 파서가 임의 크기 할당을 허용하지 않는가?
    2. 타입 검증 없이 역직렬화된 데이터를 포인터/오프셋으로 사용하지 않는가?
    3. 신뢰되지 않은 프로세스로부터의 IPC 메시지를 수용하는가?
```

## A4 입출력 경계 (Input/Output)

```yaml
CLI_Argument_Injection:
  question: "CLI 인자/환경 변수가 안전하게 파싱되는가?"
  trace: |
    1. 파일 경로 인자에 path traversal(../) 방어가 있는가?
    2. 환경 변수 값이 명령 실행에 직접 삽입되지 않는가?
    3. 사용자 제공 URL이 SSRF 없이 처리되는가?

Deep_Link_Handler:
  question: "커스텀 URL 스킴/딥링크 처리가 안전한가?"
  trace: |
    1. 등록된 URL 스킴(app://, custom://) 핸들러에서 파라미터 검증이 있는가?
    2. 딥링크로 전달된 값이 코드 실행/파일 접근에 직접 사용되지 않는가?
    3. 외부 앱이 딥링크로 특권 동작을 트리거할 수 없는가?
```

## A6 의존성 (Dependencies)

```yaml
Native_Library_Loading:
  question: "동적 라이브러리 로딩이 안전한가?"
  trace: |
    1. DLL/dylib/so 로딩 경로가 절대 경로 또는 서명 검증을 사용하는가?
    2. DLL hijacking/preloading 공격에 취약하지 않은가?
    3. 플러그인 로딩 시 서명 검증이 있는가?

Auto_Update_Integrity:
  question: "자동 업데이트가 무결성을 검증하는가?"
  trace: |
    1. 업데이트 다운로드가 TLS + 코드 서명 검증을 모두 사용하는가?
    2. 업데이트 서버 응답을 파싱할 때 서버 응답을 맹신하지 않는가?
    3. Rollback attack(이전 버전 강제 설치)이 방어되는가?
```

## A8 리소스 (Resource Consumption)

```yaml
Memory_Safety:
  question: "메모리 안전성이 확보되는가?"
  trace: |
    1. C/C++ 코드에서 bounds checking이 일관적인가?
    2. use-after-free, double-free 패턴이 없는가?
    3. Rust unsafe 블록이 최소화되고 검증되었는가?
    4. 사용자 입력 크기에 비례하는 할당에 상한이 있는가?
```

---

## Domain_P0_Definition (Attack Surface Priority)

> 이 섹션은 skills/ch015/common/recon/middleware-inventory.md의 Domain_P0_Dispatch에서 참조된다.
> NativeClient 도메인에서 P0-P3 분류 기준을 정의한다.

```yaml
Domain_P0_Definition:
  도메인: "NativeClient"
  P0_정의: |
    공격자 제어 입력(파일, 네트워크, IPC)이 방어 계층 없이
    메모리 조작/코드 실행/파일시스템 접근에 도달하는 경로.
    신뢰되지 않은 소스에서 파싱하는 모든 경로가 P0이다.

  P0_진입점:
    - "파일 파서 (사용자가 열 수 있는 모든 파일 포맷의 read/parse 함수)"
    - "IPC command handler (Tauri #[tauri::command], Electron ipcMain.handle)"
    - "네트워크 수신 핸들러 (TCP/UDP/WebSocket listener의 메시지 파싱)"
    - "딥링크/URL 스킴 핸들러 (app://, custom:// 프로토콜)"
    - "CLI 인자 파서 (argv 처리, 특히 파일 경로/URL 인자)"
    - "드래그 앤 드롭 핸들러 (외부 파일 수용)"
    - "클립보드 읽기 (붙여넣기 시 파싱)"

  P0_식별_Grep_패턴:
    - "#\\[tauri::command\\]|#\\[command\\]"         # Tauri IPC
    - "ipcMain\\.handle|ipcMain\\.on"               # Electron IPC
    - "BrowserWindow|webContents"                   # Electron WebView
    - "fread|fopen|read_file|parse_file"            # C/C++ 파일 파서
    - "std::fs::read|File::open"                    # Rust 파일 읽기
    - "recv|recvfrom|read.*socket"                  # 네트워크 수신
    - "NSAppleEventManager|handleOpen"              # macOS URL 스킴
    - "WM_COPYDATA|CreateNamedPipe"                 # Windows IPC
    - "drop.*event|dragover|ondrop"                 # 드래그 앤 드롭

  P0_방어선 (분석 필수):
    - "입력 크기/형식 검증 (파일 헤더, magic bytes, 크기 상한)"
    - "메모리 안전 파싱 (bounds check, safe allocator)"
    - "IPC 호출자 검증 (origin check, process ID 검증)"
    - "샌드박스/권한 분리 (OS sandbox, capability-based access)"

  P1_정의: |
    로컬 인증 후 접근 가능한 특권 기능.
    예: 관리자 모드, 설정 변경, 플러그인 설치 등.

  P1_진입점:
    - "관리자 전용 IPC command (권한 상승 후 사용 가능)"
    - "설정 파일 쓰기 (인증된 사용자의 설정 변경)"
    - "플러그인/확장 설치 경로 (서명 검증 후)"

  P2_정의: "프로세스 내부 모듈 간 통신 (외부 직접 접근 불가)"
  P3_정의: "개발자/디버그 전용 경로 (릴리즈 빌드에서 비활성화)"

  보수적_기본값: |
    외부 입력(파일, 네트워크, IPC)을 수용하는 코드가 있으면 → P0으로 분류.
    "우리 앱만 이 IPC를 호출한다"는 가정은 하지 않는다.

  분석_순서: |
    1. 파일 파서 코드를 먼저 분석 (메모리 안전성 + 크기 검증)
    2. IPC command 핸들러 전수 확인 (인증/인가 유무)
    3. 네트워크 리스너/딥링크 핸들러
    4. 동적 라이브러리 로딩 + 자동 업데이트 경로
    5. P1 (관리자 기능, 설정 변경)
```
