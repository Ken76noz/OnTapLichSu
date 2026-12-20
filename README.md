# Ôn tập Trắc nghiệm Đa môn — Lịch sử 12 (Đề cương cuối kì I)

Ứng dụng web ôn tập trắc nghiệm nhẹ, không đồng hồ đếm ngược, giao diện dịu mắt (Sáng/Tối) tối ưu cho cả **điện thoại** và **máy tính**. Chạy trực tiếp được khi mở file HTML (`file://`) **và** khi triển khai lên web tĩnh (GitHub Pages, Netlify, Vercel).

## Tính năng chính

- **Kiến trúc đa môn**: chọn môn học ngay trên thanh tiêu đề, toàn bộ tiến độ lưu riêng theo từng `subjectId` trong `localStorage`.
- **Trang chủ linh hoạt (không ép làm lần lượt)**:
  - **Ôn theo chủ đề**: chọn riêng bất kỳ mảng nào (*Cách mạng tháng Tám 1945*, *Kháng chiến chống Pháp*, *Kháng chiến chống Mỹ*, *Bảo vệ Tổ quốc & bài học kinh nghiệm*, *Đúng/Sai tư liệu*).
  - **Ôn tập trung tất cả kiến thức**: làm trọn bộ 51 câu hoặc riêng 45 câu MCQ, kèm công tắc **Xáo trộn thứ tự câu hỏi** và **Xáo trộn vị trí đáp án A/B/C/D** (tự động ánh xạ chính xác giải thích gốc sau khi xáo trộn).
  - Các mục riêng: **Làm Phần II (Đúng/Sai – 6 câu / 24 ý)**, **Ôn tập câu sai** (kèm badge đếm), **Câu đã đánh dấu ⭐**, **Học nhanh (Flashcard)**, **Tìm kiếm từ khóa** và **Đặt lại tiến độ** (modal xác nhận trong app).
- **Logic làm bài thông minh**:
  - **Phần I (MCQ)**: chọn đáp án → bấm **Xác nhận** → khóa câu. Mặc định chỉ hiện giải thích của **đáp án bạn chọn** (và **đáp án đúng** nếu làm sai), kèm nút **"Xem giải thích tất cả các đáp án"** (cả 4 phương án + mẹo nhớ).
  - **Phần II (Đúng/Sai tư liệu)**: hiển thị đoạn tư liệu, nguồn trích dẫn và 4 mệnh đề `a, b, c, d`. Chấm theo **số ý đúng / 4 ý** (không dùng thang điểm THPT 0.1/0.25/0.5/1.0). Nếu sai ít nhất 1/4 ý sẽ lưu **cả câu (đủ 4 ý + tư liệu)** vào danh sách ôn tập câu sai.
  - Trong chế độ **Ôn tập câu sai**, làm đúng lại (MCQ đúng; Đúng/Sai đúng 4/4 ý) sẽ tự động gỡ khỏi danh sách câu sai.
  - Điều hướng tự do bằng nút Trước / Sau và **Lưới chọn nhanh số câu** (sidebar trên desktop, drawer trượt trên tablet/mobile).
- **Tiện ích học tập**: Bookmark ⭐, Flashcard lọc theo chủ đề/câu sai/đánh dấu, tìm kiếm tiếng Việt không phân biệt dấu, giao diện Sáng/Tối lưu tự động.

## Phím tắt trên máy tính

Chỉ kích hoạt khi không đang nhập liệu trong ô tìm kiếm và không mở modal:

| Phím | Tác dụng |
|---|---|
| `A` / `B` / `C` / `D` hoặc `1` / `2` / `3` / `4` | Chọn phương án Phần I (theo thứ tự đang hiển thị) |
| `Enter` | Xác nhận đáp án (nếu chưa xác nhận) hoặc sang câu tiếp theo |
| `←` / `→` | Câu trước / câu sau (hoặc thẻ flashcard trước / sau) |
| `S` hoặc `B` | Đánh dấu / bỏ đánh dấu ⭐ câu hiện tại |
| `Space` (trong Flashcard) | Lật thẻ hiện / ẩn đáp án |
| `/` | Mở nhanh hộp tìm kiếm |
| `Esc` | Đóng modal hoặc bảng lưới câu hỏi |

## Cách mở và sử dụng

### Cách 1: Mở trực tiếp (không cần cài gì)
Nhấn đúp mở file [`index.html`](index.html) bằng trình duyệt (Chrome, Edge, Safari, Firefox). Ứng dụng tự động nạp dữ liệu từ [`data/bundle.js`](data/bundle.js).

### Cách 2: Chạy máy chủ cục bộ (khuyên dùng khi thêm môn / sửa JSON)
```bash
python -m http.server 8000
```
Sau đó mở `http://localhost:8000` trên trình duyệt. Khi chạy qua HTTP/HTTPS, ứng dụng sẽ ưu tiên `fetch('data/manifest.json')` và các file JSON riêng lẻ (tự fallback sang `data/bundle.js` nếu tải thất bại).

## Cấu trúc thư mục

```text
├── index.html                  # Khung HTML chính
├── styles.css                  # Design System (Light/Dark, Responsive)
├── DESIGN_SPEC.md              # Tài liệu đặc tả class & giao diện
├── app.js                      # Toàn bộ logic ứng dụng quiz
├── README.md                   # Hướng dẫn sử dụng & mở rộng
├── data/
│   ├── manifest.json           # Danh sách môn học
│   ├── bundle.js               # File gộp tự động để chạy file://
│   ├── subjects/
│   │   └── su-12-hk1.json      # Dữ liệu câu hỏi Sử 12 HK1 (51 câu)
│   └── explanations/
│       └── su-12-hk1.json      # Giải thích chi tiết (180 MCQ + 24 TF + 51 mẹo nhớ)
└── scripts/
    ├── extract_docx.py         # Script trích xuất từ file .docx gốc
    └── build_bundle.py         # Script gom JSON -> data/bundle.js
```

## Hướng dẫn thêm môn học mới

Chỉ cần 3 bước ngắn (không phải sửa code trong `app.js` hay `index.html`):

1. **Thêm file câu hỏi** `data/subjects/<ma-mon>.json` (theo cùng cấu trúc với `su-12-hk1.json`) và (tùy chọn) **file giải thích** `data/explanations/<ma-mon>.json` (theo cùng cấu trúc với `data/explanations/su-12-hk1.json`).
2. **Khai báo trong `data/manifest.json`**: thêm 1 object vào mảng `"subjects"`:
   ```json
   {
     "id": "dia-12-hk1",
     "title": "Địa lí 12 – Đề cương cuối kì I",
     "shortTitle": "Địa 12 HK I",
     "description": "Mô tả ngắn môn học.",
     "totalQuestions": 40,
     "mcqCount": 36,
     "tfCount": 4,
     "dataFile": "data/subjects/dia-12-hk1.json",
     "explanationsFile": "data/explanations/dia-12-hk1.json",
     "topics": [
       { "id": "chu-de-1", "label": "Chủ đề 1", "description": "..." }
     ]
   }
   ```
3. **Cập nhật bundle cho `file://`**:
   ```bash
   python scripts/build_bundle.py
   ```
   Sau khi chạy xong, bộ chọn môn học trên thanh tiêu đề sẽ tự bật để chuyển đổi giữa các môn.

## Cách đưa lên web tĩnh (Deploy)

Vì toàn bộ là HTML/CSS/JS thuần, không cần backend hay bước build phức tạp:

- **GitHub Pages**: đẩy toàn bộ thư mục lên repo GitHub → **Settings → Pages → Build and deployment** → chọn branch `main`, thư mục `/ (root)` → **Save**.
- **Netlify**: kéo thả thư mục dự án vào Netlify Drop (hoặc kết nối Git repo, để trống Build Command, Publish directory = `.`).
- **Vercel**: import Git repo, Framework Preset = **Other**, Output Directory = `.`.

> Nhớ chạy `python scripts/build_bundle.py` trước khi commit/deploy nếu bạn vừa sửa file JSON để bản `file://` và bản web luôn đồng bộ.

## Lưu ý về dữ liệu gốc (`HS- ĐỀ CƯƠNG 12 CUỐI KÌ I.docx`)

Dữ liệu giữ nguyên 100% đáp án theo **highlight vàng** của file gốc, đồng thời ghi chú minh bạch ngay trong ứng dụng và phần giải thích:
- **Câu 15 & Câu 27**: trùng nội dung (giữ nguyên cả hai để khớp số câu đề cương gốc).
- **Câu 21 (phương án B)**: đề gốc ghi "Đường 19 – Nam Lào" (sự kiện chuẩn năm 1971 là "Đường 9 – Nam Lào").
- **Câu 30**: file gốc highlight vàng **A. Tây Ban Nha**, trong khi kiến thức lịch sử chuẩn về lực lượng giải giáp quân Nhật ở phía bắc vĩ tuyến 16 là **D. Trung Hoa Dân quốc** (đã ghi chú rõ trong giải thích để tránh học nhầm).
- **Câu 32**: câu bị ngắt xuống dòng sau chữ "của" trong bản gốc, đã ghép đầy đủ.
- **Câu 50 (ý d)**: giữ đáp án gốc **Sai** theo bản không highlight (có ghi chú ngữ cảnh tư liệu).
