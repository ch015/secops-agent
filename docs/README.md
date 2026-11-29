# 문서 안내

이 저장소에 남아 있는 호스트·런타임·업무 패키지의 실행 계약을 찾는 진입점이다. 설치·실행 방법은 [루트 README](../README.md), 문서 수정 기준은 [문서 관리 기준](documentation-policy.md)을 따른다.

## 실행과 개발 계약

| 확인할 내용 | 문서 |
|---|---|
| 시작·패키지 선택·CLI·API 사용 | [루트 README](../README.md) |
| 서비스 API·모델 라우팅·실행 상태·후속 범위 | [상세 명세](agent-service-spec.md) |
| 공통 실행·기록·복구·SessionBackend | [런타임](../agent-runtime/README.md) |
| 공개 API 타입·위임 인증 규격 | [agent-protocol](../packages/agent-protocol/README.md) |
| 원격 접속 클라이언트·헬스체크 | [agent-client](../packages/agent-client/README.md) |
| 도구·MCP·외부 API·스킬 정책 | [도구 연결](tools.md) |
| 모델 입력·API·로그의 민감정보 마스킹 | [민감정보 전달 정책](sensitive-data.md) |
| RAG 조회와 원본 수집 라이브러리 | [v1 계약](knowledge-contract-v1.md), [소스/v2 계약](knowledge-sources.md) |
| 보안 진단 방법론 적용 범위 | [pen-agent 실행 계약](../packages/pen-agent/runtime.md), [스킬 참조 대조표](skill-reference-map.md) |
| 문서 작성·기밀정보 기준 | [문서 관리 기준](documentation-policy.md) |

## 범위

- 업무 패키지는 `dev-agents`(개발 보조)와 `pen-agent`(보안 진단)이다. 새 업무는 플러그인 계약으로 추가하며 런타임에 도메인 계층을 넣지 않는다.
- 배포 기준은 컨테이너 이미지다. 단일 노드 실행 예시는 [`docker-compose.yml`](../docker-compose.yml)과 `docker/`에 있다. 메신저 채널 연동, 외부 게이트웨이, 클러스터 배포 매니페스트와 비밀 저장소 연동은 이 저장소 범위 밖이다.
- 상세 명세의 미구현 항목(A2A·메신저 채널 등)은 목표 계약이며 구현된 기능으로 안내하지 않는다.

## 출처 보존

Pi 제거의 출처·MIT 고지는 [교체 기록](pi-decoupling.md)과 [MIT 고지](licenses/pi-MIT.txt)에 보존한다. `packages/*/resources`와 provenance는 원본 스냅샷이므로 최신 문구로 일괄 치환하지 않는다.
