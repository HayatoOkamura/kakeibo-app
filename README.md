# 家計仕分け

マネーフォワードMEの家計簿CSVを取り込み、支出を「固定費・変動費・特別費」に分けて表示するPWAです。

- ホスティング：GitHub Pages
- ログイン：Firebase Authentication（Google）。Firestore の `allowlist` に登録したアカウントのみ利用可
- データ：Cloud Firestore

## セットアップの要点

1. Firebase でプロジェクトを作り、Google ログインと Firestore を有効にする
2. `firestore.rules` をルールに貼り付けて公開する
3. Firestore に `allowlist/{メールアドレス}` のドキュメントを作る
4. 承認済みドメインに `ユーザー名.github.io` を追加する
5. `config.js` に firebaseConfig を貼り付け、このフォルダの中身を GitHub にアップロードして Pages を有効にする

`config.js` が初期状態のままだと、サンプルデータで動くデモモードで起動します。
詳しい手順は別途お渡しした手順書を参照してください。
