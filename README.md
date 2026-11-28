# Daily Business English

毎晩届くビジネス英語の定型表現を、クイズ → 会話 → 答え合わせ と間隔反復で定着させる、スマホ向けの学習アプリ（PWA）。

教材は Claude のスケジュールタスク「Daily Business English」が毎日19:00（JST）ごろに `data/` へ追加する。追加されると GitHub Pages に反映され、GitHub Actions からスマホに通知が届く。

## 使い方（Android）

1. Chromeで公開URL（`https://kazuma2002.github.io/BUSINESS_ENGLISH_APP/`）を開く。
2. メニュー（︙）→「ホーム画面に追加」（または「アプリをインストール」）を選ぶ。
3. 一度オンラインで開いた後は、通信なしでも起動できる。読み上げをオフラインで使うには、Androidの「テキスト読み上げ」で英語の音声データをダウンロードしておく。

## 画面

| 画面 | 内容 |
|---|---|
| 今日 | その日の3場面。日本語クイズ → 会話（読み上げ・ロールプレイ）→ 答え合わせ＋表現メモ。「この場面を完了」で3表現が復習に入る |
| 復習 | 間隔反復。○（言えた）／△（あいまい）／×（言えない）で次の出題日が決まる。Day 1〜87 の取り込み分は1日10個ずつ加わる（記録 → 設定で変更可） |
| 表現集 | 全表現をチャネル・習熟度・キーワードで検索。日別一覧からは過去の日も開ける |
| 記録 | 連続日数・習熟度・直近14日の学習量。通知・読み上げ・バックアップの設定 |

各表現の「自分で英文を作って添削を頼む」から、書いた英文を添削依頼の文面ごとコピーして Claude に送れる。

## 通知の設定（最初に1回だけ）

1. ホーム画面に追加したアプリで「記録 → 通知を有効にする」を押し、通知を許可する。
2. 表示された設定値をコピーする（通知用の鍵と、この端末の宛先が入っている）。
3. GitHub でこのリポジトリの Settings → Secrets and variables → Actions → New repository secret を開き、Name を `PUSH_CONFIG`、Secret をコピーした値にして保存する。
4. Actions → Notify → Run workflow を押すと、テスト通知が届く。

機種変更やアプリの再インストールをしたら、1〜3をやり直して `PUSH_CONFIG` を更新する。複数端末で受け取る場合は、各端末の設定値を `[{...}, {...}]` の配列にまとめて登録する。

## 構成

| ファイル | 役割 |
|---|---|
| `index.html` / `styles.css` / `app.js` | 画面と動作。ライブラリやビルド工程は使わない |
| `sw.js` | Service Worker。アプリ本体はキャッシュ優先、教材は通信優先で取得し、通知を表示する |
| `data/index.json` | 日ごとの場面と表現IDの一覧、最新Day、前回の申し送り |
| `data/expressions.json` | 全表現のマスタ（フレーム・日本語の意図・温度感・例文・差し替え候補・出題日） |
| `data/days/day-NNN.json` | 新形式の1日分（場面設定・クイズ・会話・表現メモ・例文補完・申し送り） |
| `scripts/context.mjs` | 次の1日分を作るための参照情報（直近14日・申し送り・再出題候補・例文補完候補）を出力する |
| `scripts/add_day.mjs` | 下書きJSONを検査し、1日分を `data/` に追加する |
| `scripts/validate.mjs` | データ全体の整合性検査 |
| `scripts/notify.mjs` / `.github/workflows/notify.yml` | 教材の追加時にWeb Pushで通知する |
| `docs/day-example.json` | 下書きJSONの見本 |

Day 1〜87 は旧形式の学習履歴（`eibiz_history.md`）から取り込んだ。会話は残っていないため、表現・場面・チャネルと日本語の意図のみを持つ。例文はスケジュールタスクが毎日少しずつ補完する。

## 教材を手で追加するとき

```sh
node scripts/context.mjs                    # 参照情報を確認する
node scripts/context.mjs --search "push back" # 既出かどうか調べる
node scripts/add_day.mjs drafts/day.json --dry-run
node scripts/add_day.mjs drafts/day.json
node scripts/validate.mjs
```

## アプリを更新するとき

アプリのファイルを変更したら、`sw.js` の `VERSION` と `app.js` の `APP_VERSION` を同じ値に上げて main に push する。アプリを開くと「新しいバージョンがある」と表示されるので「更新する」を押す。教材データの追加だけなら上げる必要はない。

## 学習記録

記録はブラウザ内（IndexedDB）にだけ保存される。記録 → データ から JSON に書き出し・復元できる。
