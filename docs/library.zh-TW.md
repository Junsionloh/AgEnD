# 資源庫（Skill）

資源庫是 AgEnD 資料夾裡的一個地方，用來存放 **Skill**。Agent 只有在管理員把某個 Skill 掛載到它身上時才會拿到
（見下方「把 Skill 掛載到 Agent」）；沒掛載任何東西的 Agent 完全不變，不論資源庫是空的還是滿的。
在匯出的 Agent 檔案裡引用資源庫項目是之後另外的步驟（匯出檔已經預留一個空的 `library:` 欄位）。

從側邊欄的 **資源庫**（`/ui/library`）開啟。只有管理員可以使用；沒用過的 fleet 不會產生 `library/` 資料夾。

## 總覽

這一頁是總覽：這個 AgEnD 有哪些 **Skill**、**工具**和 **MCP server**，以及哪些 Agent 在使用。版面和設定頁一樣：左邊是分類列表（設定頁自己的 `.s-nav`），
右邊只顯示選到的分類，上面有篩選框；手機上 `/ui/library` 是分類列表，點一個分類才進到它自己的頁面（`/ui/library/skills`、`/tools`、`/mcp`），有返回連結。
每個項目是**兩行**的一列，三個分類一模一樣：第一行是名稱和說明（截斷成一行），第二行是使用中的 Agent、適用角色或大小、以及內建／資源庫標記。
「詳細內容」固定在列的右側、對列垂直置中，不會跟著內容移位（旁邊還有導出和刪除；寬度小於 600 px 時，列裡只留「詳細內容」，導出和刪除在它打開的對話框裡）。
一列最多顯示三個 Agent 標籤（手機一個），其餘收成 **+N**，點它會打開該項目，不會讓列變高。每個分類有兩組：

- **內建・唯讀**：隨 AgEnD 附帶，從套件與程式碼列出，不能在這裡修改：內建 Skill（`src/general-knowledge/skills`，並標出適用角色：General、一般 Agent、Classic bot）、
  `tool_set` 各 profile（`TOOL_PROFILES`，含工具清單）、AgEnD 自己的 `agend` MCP server。
- **資源庫**：下面的資源庫項目，可新增、導入、導出、檢視、編輯（Skill）、刪除。

**使用中**是一排標籤，每個 Agent 一個：內建 Skill 依 Agent 的角色（General 拿到全部，其他 Agent 拿到標給一般 Agent 的，且只算 CLI 有 skill 資料夾的）、
工具組依 Agent 的 `tool_set`（和 daemon 用同一條規則）、`agend` MCP server 是所有 Agent、資源庫 Skill 依掛載到哪些 Agent。點標籤會開啟該 Agent：
資源庫 Skill 直接到「設定 → 該 Agent → 工作目錄 → Skills」，其他到該 Agent 頁。資源庫 Skill 另有一個 **＋** 標籤：挑 Agent 就會寫進它們的設定，
寫的是同一個 `library` 值、同一個 `PATCH /api/settings/fleet/instances/<name>`、同一個 Apply，和在 Agent 自己的設定頁勾選完全一樣
（`settings-model.js` 的 `agentPatchRequest`／`libraryMountPatch` 是這個寫入唯一的一份）。下次啟動時生效。內建的標籤只能跳轉，內建項目不能加也不能改。

這一頁只讀現有設定，自己不改任何東西：除非你用 **＋**（或 Agent 自己的設定），否則不會改變任何 Agent 的檔案、設定或啟動指令。
資源庫 Skill 掛在 CLI 沒有 skill 資料夾的 Agent 上（對照表在 `src/native-skills-dir.ts`），標籤和 Agent 設定頁的「Skills」卡都會標出：它在那裡不會生效。

## 位置

```
<AGEND_HOME>/library/
  skills/<id>/SKILL.md          # 另可有附屬檔（references/、scripts/ …）
  library.lock.json             # 每個項目的 sha256、大小與來源
```

`<id>` 是小寫英文、數字和連字號（最多 64 字），規則和內建 skill 相同。

## Skill

沿用 Claude Code／Multica 的格式：一個資料夾，裡面的 `SKILL.md` 以 `---` 區塊開頭，寫上 `name`（必須等於 `<id>`）和 `description`，
後面是指示內容。附屬檔必須是文字檔。上限：`SKILL.md` 100 KiB、其他檔案各 200 KiB、全部 384 KiB 與 64 個檔案；路徑為相對路徑、以 `/` 分隔、
最深 6 層，只能用英文、數字、`.`、`_`、`-`，不能隱藏，也不能跳出資料夾。

## MCP server

資源庫不存放 MCP server。MCP server 是 **AgEnD 連接器**：在 **Settings → AgEnD connectors** 加一次（寫在 `fleet.yaml` 的
`mcp_servers`），由 Fleet 的閘道代跑，密鑰不會進到任何 Agent——見[連接器設計](design/agend-connector.md)。

資源庫的 **MCP server** 分類是唯讀的。它列出 AgEnD 自己的 `agend` server 和每個 AgEnD 連接器：id、顯示名稱、它執行什麼（指令的檔名，或網址的主機
名稱——不顯示參數、設定、標頭或密鑰），以及哪些 Agent 在用（Agent 自己的 `mcp_servers`，沒設就跟 `defaults.mcp_servers`）。每一列都連到
**設定 → AgEnD connectors**，連接器的新增、修改和指派都在那裡。這一頁不讀任何密鑰，也不寫任何東西。

**舊版 fork 留下的設定。**本 fork 早期版本存放的資源庫 MCP server——`fleet.yaml` 裡的 `instances.<name>.library.mcp`／`library.paused.mcp`，
以及資料夾裡的 `library/mcp/*.yaml`、`library/mcp-confirmed.json`——不會報錯、不會被刪除，也不會生效：不會交給任何 Agent。啟動時 log 會記一次
（`fleet.yaml` 的鍵由設定檢查記，檔案由 Fleet 記），資源庫的 MCP server 頁也會顯示一行提示。請到「設定 → AgEnD connectors」重新加入；加好之後，
舊的鍵和檔案可以自己移除。

## 把 Skill 掛載到 Agent

Agent 設定頁的卡叫 **Skills**，和資源庫的分類同名，分兩區。**已指派給此 Agent** 列出資源庫裡指派給它的 Skill——有外框的清單、列與列之間有分隔線，每列依序是圖示、粗體名稱加一行說明（過長截斷）、下方是狀態（已暫停、已不在資源庫…），右側是 **啟用開關**和**刪除（垃圾桶）**；刪除會先確認，並把 Skill 從這個 Agent 移除，開關則是**暫停但不移除**。這一區標題列有「關閉開關可暫停使用而不移除；重新啟動此 Agent 後生效」，右側是 **＋ 新增**：挑選對話框列出還沒指派的資源庫 Skill，有篩選框；點一項先用資源庫自己的預覽（frontmatter、渲染後的 SKILL.md、檔案）看過，再按「啟用」才指派。可以連續指派多個，關掉對話框回到卡片。這一區是空的時候顯示虛線外框和一行說明（「還沒有指派資源庫的 Skill」）。**內建（依角色自動帶入）**預設收合：該角色的內建 Skill，展開後樣式和上一區一致，標「內建」、沒有控制項。切換、移除、新增都只改表單，存檔仍是設定頁自己的 Save。（MCP server 不在這張卡上：它們是 AgEnD 連接器，在同一頁工作目錄的「AgEnD connectors」列選擇。）

**暫停的 Skill（`library.paused`）。**暫停的 Skill 是「已指派但不交給 Agent」：它會從 `library.skills` 移到 `library.paused: { skills: [id…] }`。所以 `skills` 仍然就是「交給 Agent 的」——發佈程式和舊版 AgEnD 都只讀它——暫停的 Skill 不會發佈進 skill 資料夾（先前發佈過的副本在下次啟動時移除）。同一個 id 只能在 `skills` 或 `paused.skills` 其中之一（`fleet.yaml` 兩邊都有會被拒絕）。沒用到暫停的 Agent 沒有 `paused` 鍵，設定檔與啟動指令逐 byte 不變（有 golden 測試）。資源庫的「使用中」標籤只算交給 Agent 的。

管理員在 **設定 → 該 Agent → 工作目錄 → Skills** 用 **＋ 新增** 啟用資源庫的 Skill，或直接寫在 `fleet.yaml`：

```yaml
instances:
  reviewer:
    library:
      skills: [pr-review, triage]
```

只有管理員能設定（設定頁或 `fleet.yaml`）；沒有任何 Agent 工具能改它，fleet 的 `defaults` 也不能。它在 Agent 下次啟動時套用，所以變更會重啟該 Agent。
內建 Skill 依 Agent 的角色自動帶入，不在這份清單裡。

每次啟動，AgEnD 會把掛載的 Skill 複製到 Agent 的 CLI 讀取的資料夾（`.claude/skills`、`.agents/skills`、`.grok/skills`、`.kiro/skills`，和內建 Skill 相同），
並把寫過的項目記在**自己的**檔案 `.agend-library-skills.json`，與內建 Skill 的記錄（`.agend-managed-skills.json`）並排，後者完全不碰。

- **同名誰優先：** 你自己建的資料夾 > 內建 Skill > 資源庫 Skill。記錄裡沒有的資料夾是你的，絕不更動或刪除；和內建 Skill 同名的資源庫 Skill 會被略過（並在 log 說一次）。
- **取消掛載**只刪記錄裡列出的資料夾，而且只刪「內容仍和 AgEnD 寫入時完全一樣」的（記錄裡保存了它的 hash）。沒掛載過、也沒有記錄的 Agent 不會多出任何檔案。
- **只有通過所有規則、且仍是儲存當時內容的 Skill 才會交出去。** 在資源庫資料夾裡被手動改過、或沒經過資源庫頁儲存就放進去的 Skill，要重新儲存後才會交出去；已經交出去的維持原樣。
- **共用同一個工作目錄的 Agent** 共用它的 skill 資料夾，所以該資料夾拿到它們掛載的聯集（否則每次啟動都會刪掉另一個 Agent 拿到的東西）。
- **你在已發佈資料夾裡做的修改就是你的。** 若已發佈的資料夾和 AgEnD 寫入的內容不同（你改過，或換成你自己的同名資料夾），AgEnD 不會用資源庫的更新覆蓋它，
  也絕不刪除它，連取消掛載也不會（只是把它從記錄移除，並在 log 說明）。想拿回資源庫的版本，請刪掉該資料夾並重啟 Agent。
- **何時同步：** 只有 fleet Agent 或 General 啟動時才會發佈（ClassicBot 房間、Windows native Agent 不會）。已刪除的 Agent 留在共用資料夾的 skill，
  要等同一資料夾的另一個 Agent 重啟後才會被清掉（那次啟動會清除不再掛載的項目）。

## 密鑰

任何看起來像金鑰、token 或密碼的內容（和 Agent 匯出用同一套掃描）都會被拒絕，並說明哪個檔案、第幾行，不會顯示值。

## 安全

讀取時把資料夾當作不可信：不跟隨 symlink（含有 symlink 的項目會顯示「無法使用」）、限制大小、只列出合法 id。寫入先驗證再原子地寫入。
鎖檔讓之後的步驟能分辨「被手動改過」、「不是從這個頁面加入」和「檔案不見了」的項目。

## Web 路由（僅管理員）

`GET /ui/library/list`、`GET /ui/library/item?kind=skill&id=<id>`、`GET /ui/library/overview`（內建 Skill、工具組、`agend` MCP server 與使用情形；唯讀）、`POST /ui/library/save`（`expect`：編輯器讀到的雜湊；Skill 已被改過則回 `changed`；**取代**（`overwrite: true`）不帶 `expect` 會被拒絕（`expect_required`），和內建 Skill 同名則回 `exists`）、`POST /ui/library/delete`。Skill 的 `item` 另外附 `fields` 和 `body`（把 SKILL.md 拆開給畫面用）。

Skill 的導入與導出（AGEND-257）：`GET /ui/library/export?id=<id>[&builtin=1]`、`GET /ui/library/export-all`（zip 下載）、`GET /ui/library/builtin?name=<name>`（顯示用的內建 Skill）、
`POST /ui/library/import/preview?filename=` 和 `POST /ui/library/import?sha256=&decisions=`（body 是上傳檔案的 bytes；`decisions` 是 URL 編碼的 JSON：`{ "<名稱>": { "action": "overwrite"|"rename"|"skip", "as": "<新名稱>" } }`）。

Agent 導出／導入帶資源庫 Skill（AGEND-245；格式與流程見 [features](features.zh-TW.md)）：`POST /ui/agent-export/build` 的 `include` 可含 `librarySkills`，並可帶 `embed: true|false`（回應另有 `libraryAssigned`、`libraryOmitted`、`library` 計數）；`POST /ui/agent-export/library-status`（`{ text }`：把檔案 `library` 區塊的每個 Skill 和這個資源庫比對——`present`／`differs`／`missing-embedded`／`missing`，附 SKILL.md；只讀取）與 `POST /ui/agent-export/library-apply`（`{ text, instance, choices }`：寫入被選的 Skill，絕不覆蓋本機項目，回傳表單可以拿的 id；不會改任何 Agent 設定）。和其他路由一樣僅限管理員。
