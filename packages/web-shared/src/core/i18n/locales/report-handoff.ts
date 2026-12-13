const zh = {
  sendTV: "发送到 TV",
  onDevice:
    "在另一台设备的浏览器打开此地址，用同一账号独立登录。发送前请确认谁能看到屏幕。",
  localOnly:
    "此地址仅限本机。请用另一个浏览器配置或隐私窗口独立登录，勿复制当前标签页。",
  how: "请在连接同一服务的 TV 上独立登录同一账号，点「接收报告」。两套默认桌面安装使用各自的本地服务，无法直接互发。",
  privacy:
    "仅在受信任的设备上接收。请确认周围的人可以看到报告，使用结束后退出登录。",
  signOut: "退出登录",
  logoutFailed: "退出失败，请检查连接并重试。",
  loginRequired:
    "此功能需要独立登录的账号。请使用受信任的 HTTPS 页面或本机试用页面。",
  code: "一次性接收码",
  send: "发送报告",
  sent: "已发送，等待接收端确认",
  acknowledged: "接收端已确认",
  history: "更早的发送记录",
  invalid:
    "请检查接收码是否正确、未使用且在有效期内。请勿使用同一次登录收发报告。",
  sendFailed: "未能确认是否发送成功。请刷新记录，或用原码重试。",
  receive: "接收报告",
  instructions:
    "在另一台设备上用同一账号独立登录。打开已批准的核对报告，点“发送到 TV”并输入此码。接收码仅用一次，10 分钟内有效。",
  until: "有效至",
  renew: "换一个码",
  codeFailed: "接收码不可用，请重新获取。",
  inbox: "本次登录收到的报告",
  empty: "暂未收到报告",
  open: "打开报告",
  verify: "已核验报告 SHA-256",
  verifyFailed: "无法打开或核验报告。请检查连接并在安全页面重试。",
  confirm: "确认收到",
  confirmed: "已确认收到",
  pending: "待确认",
  confirmFailed: "未能核实确认结果，请刷新后再试。",
  stale: "无法刷新记录，请检查连接后重试。",
  signIn: "登录状态已变更，请确认账号后重新打开。",
  back: "返回",
  close: "关闭",
  refresh: "刷新记录",
};
type Copy = typeof zh;

const en: Copy = {
  sendTV: "Send to TV",
  onDevice:
    "Open this address in a browser on the other device and sign in separately to the same account. Check who can see the screen before sending.",
  localOnly:
    "This address only works on this computer. Sign in separately using another browser profile or a private window.",
  how: "Sign in separately to the same account on a TV connected to this service and select “Receive report”. Default desktop installations use separate local services and cannot exchange reports directly.",
  privacy:
    "Use a trusted device. Check who can see the screen and sign out when you finish.",
  signOut: "Sign out",
  logoutFailed: "Sign-out failed. Check your connection and retry.",
  loginRequired:
    "Sign in separately on a trusted HTTPS page or a local trial page to receive reports.",
  code: "One-time code",
  send: "Send report",
  sent: "Sent · Awaiting confirmation",
  acknowledged: "Confirmed by receiver",
  history: "Earlier deliveries",
  invalid:
    "Check that the code is correct, unused and unexpired. Sign in separately on each device.",
  sendFailed:
    "Delivery uncertain. Refresh the list or retry with the same code.",
  receive: "Receive report",
  instructions:
    "Sign in separately with the same account on another device. Choose “Send to TV” on an approved comparison and enter this code. It works once within 10 minutes.",
  until: "Expires at",
  renew: "Get a new code",
  codeFailed: "Code unavailable. Get a new code.",
  inbox: "Reports for this session",
  empty: "No reports yet",
  open: "Open report",
  verify: "Report SHA-256 verified",
  verifyFailed:
    "Could not open or verify the report. Check your connection and use a secure page.",
  confirm: "Confirm receipt",
  confirmed: "Receipt confirmed",
  pending: "Awaiting confirmation",
  confirmFailed: "Could not verify receipt. Refresh and try again.",
  stale: "Could not refresh. Check your connection and try again.",
  signIn: "Your session changed. Check your account and reopen this panel.",
  back: "Back",
  close: "Close",
  refresh: "Refresh list",
};

const ja: Copy = {
  sendTV: "テレビに送信",
  onDevice:
    "別の端末のブラウザでこのアドレスを開き、同じアカウントで個別にログインします。送信前に周囲を確認してください。",
  localOnly:
    "このアドレスはこの端末専用です。別のブラウザプロファイルかプライベートウィンドウで個別にログインします。",
  how: "同じサービスのテレビに同じアカウントで個別にログインし「レポートを受信」を選択します。標準のデスクトップ版同士は別々のローカルサービスを使うため直接送信できません。",
  privacy: "信頼できる端末で周囲を確認し、利用後はログアウトしてください。",
  signOut: "ログアウト",
  logoutFailed:
    "ログアウトできませんでした。接続を確認して再試行してください。",
  loginRequired:
    "信頼できる HTTPS ページかローカル試用ページで個別にログインしてください。",
  code: "ワンタイム受信コード",
  send: "レポートを送信",
  sent: "送信済み・受信側の確認待ち",
  acknowledged: "受信側が確認済み",
  history: "過去の送信履歴",
  invalid:
    "受信コードが正しく、未使用で期限内か確認してください。端末ごとにログインが必要です。",
  sendFailed:
    "送信を確認できません。履歴を更新するか、同じコードで再試行してください。",
  receive: "レポートを受信",
  instructions:
    "別の端末で同じアカウントにログインし、承認済みの照合結果で「テレビに送信」を選んでコードを入力します。10 分間に一度だけ使えます。",
  until: "有効期限",
  renew: "コードを再発行",
  codeFailed: "コードを利用できません。再発行してください。",
  inbox: "今回のログインで受信したレポート",
  empty: "受信したレポートはありません",
  open: "レポートを開く",
  verify: "レポートの SHA-256 を検証済み",
  verifyFailed:
    "レポートを開けないか、検証に失敗しました。接続を確認し、安全なページで再試行してください。",
  confirm: "受信を確認",
  confirmed: "受信確認済み",
  pending: "確認待ち",
  confirmFailed:
    "受信確認が完了していません。一覧を更新して再試行してください。",
  stale: "更新できません。接続を確認して再試行してください。",
  signIn:
    "ログイン状態が変わりました。アカウントを確認して開き直してください。",
  back: "戻る",
  close: "閉じる",
  refresh: "一覧を更新",
};

const ko: Copy = {
  sendTV: "TV로 보내기",
  onDevice:
    "다른 기기의 브라우저에서 이 주소를 열고 같은 계정으로 따로 로그인하세요. 보내기 전에 누가 화면을 볼 수 있는지 확인하세요.",
  localOnly:
    "이 주소는 이 컴퓨터에서만 사용할 수 있습니다. 다른 브라우저 프로필이나 시크릿 창에서 따로 로그인하세요.",
  how: "같은 서비스에 연결된 TV에서 같은 계정으로 따로 로그인한 후 ‘보고서 받기’를 선택하세요. 기본 데스크톱 설치는 서로 다른 로컬 서비스를 사용하므로 직접 전송할 수 없습니다.",
  privacy:
    "신뢰할 수 있는 기기에서 화면을 볼 수 있는 사람을 확인하고 사용 후 로그아웃하세요.",
  signOut: "로그아웃",
  logoutFailed: "로그아웃하지 못했습니다. 연결을 확인하고 다시 시도하세요.",
  loginRequired:
    "신뢰할 수 있는 HTTPS 페이지나 로컬 체험 페이지에서 따로 로그인하세요.",
  code: "일회용 수신 코드",
  send: "보고서 보내기",
  sent: "전송 완료 · 수신 확인 대기 중",
  acknowledged: "수신자가 확인함",
  history: "이전 전송 기록",
  invalid:
    "사용하지 않은 유효한 코드인지 확인하세요. 각 기기에서 따로 로그인해야 합니다.",
  sendFailed:
    "전송 여부를 확인할 수 없습니다. 기록을 새로 고치거나 같은 코드로 다시 시도하세요.",
  receive: "보고서 받기",
  instructions:
    "다른 기기에서 같은 계정으로 따로 로그인하세요. 승인된 비교 보고서에서 ‘TV로 보내기’를 선택하고 이 코드를 입력하세요. 코드는 10분 안에 한 번만 사용할 수 있습니다.",
  until: "만료 시각",
  renew: "새 코드 받기",
  codeFailed: "코드를 사용할 수 없습니다. 새 코드를 받으세요.",
  inbox: "이번 로그인에서 받은 보고서",
  empty: "아직 받은 보고서가 없습니다",
  open: "보고서 열기",
  verify: "보고서 SHA-256 검증 완료",
  verifyFailed:
    "보고서를 열거나 검증할 수 없습니다. 연결을 확인하고 보안 페이지에서 다시 시도하세요.",
  confirm: "수신 확인",
  confirmed: "수신 확인 완료",
  pending: "확인 대기 중",
  confirmFailed:
    "수신 확인 결과를 확인할 수 없습니다. 목록을 새로 고치고 다시 시도하세요.",
  stale: "새로 고칠 수 없습니다. 연결을 확인하고 다시 시도하세요.",
  signIn: "로그인 상태가 변경되었습니다. 계정을 확인한 후 다시 열어 주세요.",
  back: "뒤로",
  close: "닫기",
  refresh: "목록 새로 고침",
};

export function reportHandoffCopy(locale: string): Copy {
  if (locale.startsWith("zh")) return zh;
  if (locale.startsWith("ja")) return ja;
  if (locale.startsWith("ko")) return ko;
  return en;
}
