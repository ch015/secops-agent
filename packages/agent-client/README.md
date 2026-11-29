# Agent HTTP client

CLI와 게이트웨이가 공유하는 HTTP 클라이언트다. HTTPS 또는 로컬 fixture의 loopback HTTP를 사용한다. 설정된 접두 경로를 보존하며 리디렉션·임의 목적지 전환을 허용하지 않는다. 전송 재시도는 같은 요청 내용과 멱등 키를 유지하고 SSE는 마지막 전달 sequence부터 재연결한다. 실행기나 공급자 모듈을 import하지 않는다.

게이트웨이가 `AGENT_INTERNAL_TLS_ENABLED=false`를 명시한 경우에만 `allowInternalHttp: true`와 서명용 `authorize` 콜백을 전달한다. 이 예외는 설정된 `<service>.<namespace>.svc.cluster.local`의 루트 URL에만 허용한다. 일반 CLI 토큰 연결, 외부 HTTP·임의 IP·짧은 서비스명에는 적용하지 않는다. TLS 실패 시 HTTP로 자동 폴백하지 않는다.

`healthcheck.mjs`는 에이전트 컨테이너의 loopback 상태 확인을 담당한다. 동일한 TLS 옵션과 환경변수로 프로토콜을 고르고 `/health/live` 또는 `/health/ready`만 요청한다. TLS 모드는 자신의 서버 인증서를 신뢰 대상으로 지정하고 peer 인증서가 일치하는지 검사한다. 서비스 DNS용 인증서를 loopback에서 확인하기 위한 pinning이며 게이트웨이의 서버 이름/CA 검증을 완화하지 않는다.

`watch`는 선택적 `after` sequence와 비동기 listener를 지원한다. listener 완료 후에만 cursor를 전진시키므로 저장소 기록이 성공한 이벤트 위치부터 복구할 수 있다. 내부 authorize 콜백에는 메서드·URL·본문과 멱등 키/SSE cursor를 함께 전달하며 실제 요청 바인딩을 서명한다.
