# DESIGN_SPEC.md — Ôn tập Lịch sử 12 (Archival Reader)

Tài liệu tham chiếu UI/UX cho `styles.css` và hướng dẫn ghép DOM/class vào `index.html` + `app.js`.

## 1. Hệ thống màu (CSS Custom Properties)

| Vai trò | Light Mode (`:root`) | Dark Mode (`[data-theme="dark"]`) | Ghi chú |
|---|---|---|---|
| Nền chính (giấy / slate đêm) | `--bg-canvas: #FAF7F2` | `#191C21` | Dịu mắt, không đen gắt `#000` |
| Nền phụ (khung lót / pill) | `--bg-subtle: #F2ECE1` | `#21252C` | Tạo lớp thị giác nhẹ |
| Card / mặt trang sách | `--bg-surface: #FFFDF9` | `#252A32` | Tách biệt rõ bằng hairline border |
| Chữ chính | `--ink-primary: #1F242B` | `#EFE9DF` | Tương phản cao (>11:1) |
| Chữ phụ / mô tả | `--ink-secondary: #4A515C` | `#C6C0B5` | Tương phản >7:1 |
| Chữ mờ / chú thích | `--ink-muted: #686F7A` | `#9E988E` | Đạt WCAG AA (>=4.6:1) |
| Màu nhấn chính (Xanh mực) | `--accent: #1E3A5F` | `#82AADF` | Nút chính, đang chọn, tiến độ |
| Điểm nhấn vàng đồng | `--brass: #9C651C` / `--brass-bright: #C68B33` | `#E4B15C` / `#EBC073` | Bookmark ⭐, viền tư liệu, highlight tìm kiếm |
| Phản hồi Đúng (Xanh ngọc/rêu) | `--correct: #1F6347` (`--correct-soft: #E8F4EE`) | `#63BE96` | Đáp án đúng, ý Đ/S đúng |
| Phản hồi Sai (Đỏ gạch trầm) | `--wrong: #A0362D` (`--wrong-soft: #FAEBE9`) | `#E38176` | Đáp án sai, badge câu sai |
| Viền | `--border: #E2D9C9` / `--border-strong: #C9BFA9` | `#363D48` / `#4A5362` | Hairline ấm |

> Bật/tắt Dark mode: gán/gỡ attribute `data-theme="dark"` trên thẻ `<html>`.

## 2. Typography

- **Google Fonts** (đã `@import` trong `styles.css`, nên thêm `<link rel="preconnect" href="https://fonts.googleapis.com">` trong `index.html`):
  - `--font-sans`: `'Be Vietnam Pro', system-ui, ...` — UI, câu hỏi, đáp án, giải thích, nút bấm.
  - `--font-serif`: `'Lora', Georgia, serif` — Tiêu đề trang (`h1`, `h2`), tiêu đề mode card, **đoạn trích dẫn tư liệu Phần II** (`.tf-passage-text`, `line-height: 1.76`, `max-width: 68ch`), mặt trước flashcard.
- **Thang chữ**: `--text-xs` (12px), `--text-sm` (14px), `--text-base` (16px), `--text-lg` (18px), `--text-xl` (21px), `--text-2xl` (clamp 1.45–1.75rem), `--text-3xl` (clamp 1.75–2.35rem).

## 3. Breakpoints & Hành vi Responsive

- **Desktop (`>= 1024px`)**: Quiz View chia 2 cột (`minmax(0, 1fr) 280px`), lưới số câu nằm sticky bên phải. Home View chia 2 cột trên (`1.35fr / 1fr`) + 4 card tiện ích bên dưới.
- **Tablet (`768px – 1023px`)**: Home primary xếp 1 cột, card tiện ích 2×2. Quiz View 1 cột, lưới số câu chuyển thành **slide-over drawer** (`.navigator-panel.is-open`).
- **Mobile (`< 768px`)**: Header gọn (`58px`, ẩn ô search dài thay bằng `.btn-search-mobile`, hiện `.btn-open-nav-mobile` khi trong Quiz). Touch target >= `44px`. Thanh nút Trước / Xác nhận / Sau (`.quiz-actions`) ghim **sticky ở đáy màn hình** (`.view-quiz` tự chừa `padding-bottom`). Thêm class `is-quiz-view` vào `<body>` khi ở màn hình làm bài để toast tự nâng lên trên thanh đáy.
- **Màn hình rất nhỏ (`<= 390px`)**: Card tiện ích Home xếp 1 cột, tên môn học thu gọn.

## 4. Bảng map class & cấu trúc DOM gợi ý cho `builder`

### Shell & Header
| Thành phần | Class / Attribute | Ghi chú |
|---|---|---|
| Khung ứng dụng | `#app.app-shell` > `<header class="app-header">` + `<main class="app-main">` | |
| Nội dung header | `.header-inner` > `.header-left` + `.header-right` | |
| Nút về trang chủ | `button.brand-btn` > `.brand-mark` + `.brand-text` (`.brand-title`, `.brand-subtitle`) | |
| Chọn môn học (đa môn) | `.subject-select-wrap` > `select.subject-select` | Có thể ẩn `.hidden` khi chỉ 1 môn hoặc giữ gọn |
| Tìm kiếm desktop | `.header-search` > `svg.header-search-icon` + `input.header-search-input` | |
| Nút icon (Search mobile / Dark / Nav mobile) | `button.icon-btn` (kèm `.icon-btn-outlined`, `.btn-search-mobile`, `.btn-open-nav-mobile`, `.is-active`) | |

### Trang chủ (Home View)
| Thành phần | Class / Attribute | Ghi chú |
|---|---|---|
| Container view | `section.view.view-home` | Ẩn view khác bằng `.hidden` |
| Hero + tiến độ | `.home-hero` > `.home-hero-copy` (`h1`, `p`) + `.home-progress-strip` (`.home-progress-meta`, `.progress-bar` > `.progress-bar-fill`) | |
| 2 card chính | `.home-primary-grid` > `.mode-card` (thêm `.mode-card-featured` cho card nổi bật) | `.mode-card-header`, `.mode-card-title`, `.mode-card-desc` |
| Danh sách chủ đề | `.topic-list` > `button.topic-chip` (thêm `.topic-chip-wide` cho Đúng/Sai) | Gồm `.topic-chip-title`, `.topic-chip-meta`, `.topic-chip-progress > span` |
| Công tắc xáo trộn | `.mode-controls` > `label.switch-row` > `.switch-label` + `input[type="checkbox"].switch-input` + `span.switch-track` | |
| Nhóm nút hành động | `.mode-cta-group` > `button.btn.btn-primary.btn-lg` + `button.btn.btn-secondary` | |
| 4 card tiện ích | `.home-secondary-grid` > `button.option-card` (thêm `.is-empty` nếu 0 câu) | `.option-card-top` (`.option-icon` + `.badge`), `.option-card-title`, `.option-card-desc` |
| Màu icon card | `.option-icon-accent` / `.option-icon-wrong` / `.option-icon-brass` / `.option-icon-correct` | |
| Badge đếm số | `.badge` + `.badge-accent` / `.badge-brass` / `.badge-correct` / `.badge-wrong` | |
| Chân trang (Reset) | `.home-footer-actions` > `button.btn.btn-danger-ghost.btn-sm` | Mở modal xác nhận |

### Màn hình làm bài (Quiz View)
| Thành phần | Class / Attribute | Ghi chú |
|---|---|---|
| Container view | `section.view.view-quiz` | Nhớ toggle `body.classList.toggle('is-quiz-view', ...)` |
| Thanh phiên học | `.quiz-topbar` > `.quiz-session-info` (`.quiz-mode-label`, `.quiz-count-text`) + nút mở nav mobile | Không có đồng hồ |
| Thanh tiến độ mảnh | `.quiz-progress-wrap` > `.progress-bar` > `.progress-bar-fill` | |
| Bố cục 2 cột | `.quiz-layout` > `.quiz-main` + `aside.navigator-panel` | |
| Card câu hỏi | `article.question-card` | |
| Meta câu hỏi | `.question-meta` > `.question-meta-left` (`.question-index`, `.topic-pill`, `.question-part-pill`) + `button.bookmark-btn` (toggle `.is-bookmarked`) | |
| Nội dung câu hỏi | `.question-stem` (kèm `.question-note` nếu có ghi chú câu gốc) | |
| **Phần I (MCQ)** | `.options-list` > `button.option-item` > `.option-key` + `.option-text` + `.option-status-icon` | State: `.is-selected`, `.is-correct`, `.is-wrong`, `.is-locked`, `.is-dimmed` |
| **Phần II (Tư liệu)** | `figure.tf-passage` > `.tf-passage-label` + `.tf-passage-text` + `figcaption.tf-passage-source` | Khung trích dẫn serif có đường viền vàng đồng |
| **Phần II (Ý a/b/c/d)** | `.tf-score-banner` (`.is-perfect` / `.is-partial`) + `.tf-statements` > `.tf-row` (`.is-correct`/`.is-wrong`) > `.tf-row-main` (`.tf-row-content` > `.tf-key` + `.tf-text`, `.tf-toggle-group` > `button.tf-btn`) + `.tf-row-feedback` | Button state: `.is-selected`, `.is-answer-correct`, `.is-answer-wrong` |
| Hộp giải thích | `.explanation-box` (`.is-correct`/`.is-wrong`) > `.explanation-header` (`.explanation-verdict`) + `.explanation-body` (`.explanation-item` + `.takeaway-box`) | Animation mở mượt tự động |
| Thu gọn/mở rộng cả 4 đáp án | `button.explanation-expand-btn[aria-expanded]` (icon `.chevron`) + `.accordion-panel` (toggle `.is-open`) > `.accordion-inner` > `.accordion-content` | Dùng CSS grid-row transition mượt |
| Thanh nút hành động | `.quiz-actions` > nút Trước + `.quiz-actions-center` (Xác nhận / Câu tiếp) + nút Sau | Text phụ trên nút Trước/Sau bọc `.btn-nav-label` để ẩn gọn trên mobile |
| Gợi ý phím tắt | `.kbd-hint` > `<kbd class="kbd">A</kbd>` ... | Tự ẩn trên mobile/tablet |
| Bảng lưới câu hỏi | `.drawer-backdrop` (toggle `.is-open`) + `aside.navigator-panel` (toggle `.is-open`) | `.navigator-header` (`.navigator-title`, `.navigator-close`), `.navigator-stats`, `.navigator-grid` > `button.nav-cell` (`.is-current`, `.is-correct`, `.is-wrong`, `.is-bookmarked`), `.navigator-legend` |

### Tổng kết (Summary View)
| Thành phần | Class / Attribute | Ghi chú |
|---|---|---|
| Container view | `section.view.view-narrow` | |
| Tiêu đề | `.summary-header` (`h2`, `p`) | |
| 2 card Phần I & Phần II | `.summary-grid` > `.summary-card` > `.summary-card-title` + `.summary-stats` (3 × `.stat-tile` > `.stat-value` [`.is-correct`/`.is-wrong`] + `.stat-label`) + `.progress-bar` + `.summary-note` | Phần II chỉ hiện số ý đúng/tổng ý, không dùng thang điểm THPT |
| Nút hành động | `.summary-actions` | Ôn lại câu sai ngay, về trang chủ, làm lại |
| Danh sách câu sai | `.summary-wrong-list` > `button.summary-wrong-item` > `.summary-wrong-text` | |

### Học nhanh (Flashcard) & Tìm kiếm
| Thành phần | Class / Attribute | Ghi chú |
|---|---|---|
| Bộ lọc Flashcard | `.flashcard-controls-bar` > `.filter-pills` > `button.filter-pill` (`.is-active`) | |
| Thẻ lật | `.flashcard-stage` > `.flashcard` (toggle `.is-flipped`) > `.flashcard-face.flashcard-front` + `.flashcard-face.flashcard-back` | Hỗ trợ `prefers-reduced-motion` |
| Nội dung thẻ | `.flashcard-label`, `.flashcard-prompt`, `.flashcard-answer`, `.flashcard-explanation`, `.flashcard-hint`, `.flashcard-nav` | |
| Tìm kiếm | `.search-box-large` (`input`, `.search-box-icon`, `.search-clear-btn`), `.search-results-count`, `.search-results-list` > `button.search-result-item` (`.search-result-meta`, `.search-result-stem`, `.search-result-snippet`), highlight bằng `<mark>` | Dùng được trong `.modal-dialog.modal-dialog-lg` hoặc view riêng |

### Modal xác nhận, Empty state, Loading & Toast
| Thành phần | Class / Attribute | Ghi chú |
|---|---|---|
| Modal | `.modal-overlay` (toggle `.is-open`) > `.modal-dialog` (thêm `.modal-dialog-lg` cho Search) > `.modal-header` (`.modal-title`) + `.modal-body` + `.modal-footer` | Thay thế `confirm()`/`alert()` |
| Toast | `.toast-container` > `.toast` (`.is-success` / `.is-warning` / `.is-error` / `.is-leaving`) | |
| Trạng thái trống | `.empty-state` > `.empty-state-icon` + `h3` + `p` + `.btn` | |
| Đang tải | `.loading-state` > `.spinner` + `span` | |

## 5. Lưu ý tương tác & Accessibility
- Mọi trạng thái `:hover` đã bọc trong `@media (hover: hover)` để không bị dính hover trên điện thoại.
- Luôn giữ `:focus-visible` mặc định để hỗ trợ bàn phím (`Tab`, `Enter`, `ArrowLeft`/`ArrowRight`, `A-D`, `S`/`B`).
- Tất cả nội dung động (`highlight`, `passage`, `options`) chỉ cần escape HTML an toàn trước khi render; dùng `<mark>` cho từ khóa trùng khớp tìm kiếm.
