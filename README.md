# Coffee Ritual

커피가 만들어지는 순간에 머무는 명상. GRIND → BLOOM → DRIP → SWIRL → SERVE 5단계로 진행됩니다.
빌드 없는 정적 웹(`index.html`, `style.css`, `app.js`) + PWA(`manifest.webmanifest`, `sw.js`).

## 에셋

파일이 없으면 장면은 Canvas, 소리는 Web Audio로 만든 임시 버전이 나옵니다.
아래 위치에 **정확히 이 이름**으로 넣으면 자동으로 교체됩니다. 코드는 고칠 필요 없습니다.

| 위치 | 파일명 | 내용 |
|---|---|---|
| `assets/scenes/` | `1-grind.mp4` | 원두 갈기 매크로 (세로, 루프) |
| | `2-bloom.mp4` | 가루가 부풀고 기포가 터짐 |
| | `3-drip.mp4` | 방울이 맺혀 떨어짐 |
| | `4-swirl.mp4` | 소용돌이 |
| | `5-serve.mp4` | 컵이 차오르고 수증기 |
| `assets/sounds/` | `roomtone.mp3` | 처음부터 끝까지 깔리는 룸톤 (루프) |
| | `1-grind.mp3` ~ `5-serve.mp3` | 단계별 배경음 (루프, 장면과 같은 이름 규칙) |
| | `drop.mp3` | 물방울 한 번 (DRIP에서 방울이 떨어질 때 재생) |
| | `pop.mp3` | 기포 한 번 (BLOOM에서 기포가 터질 때 재생) |

- 영상: 세로(9:16), 무음, 이음새 없는 루프. H.264 MP4 권장.
- 소리: 이음새 없는 30~60초 루프가 좋습니다.
- 물방울·기포 소리는 화면과 맞춰 재생됩니다. 단계별 소리 파일에 이미 그 소리가 들어 있다면 `app.js` 맨 위의 `syncedAccents`를 `false`로 바꾸세요.

## 로컬에서 보기

로컬 서버로 열어야 합니다 (`file://`로 열면 에셋을 불러오지 못합니다).

```bash
python3 -m http.server 8000
```

브라우저에서 `http://localhost:8000`을 엽니다. 폰에서는 같은 Wi-Fi에서 `http://<컴퓨터 IP>:8000`으로 접속하세요.
(오프라인 캐시(서비스 워커)는 `localhost`나 HTTPS에서만 동작합니다.)

팁: `http://localhost:8000/?speed=20`을 열면 타임라인이 20배 빠르게 진행됩니다.
