Rename-Item -Path "c:\Users\anees\OneDrive\Desktop\email\.git" -NewName ".git_backup" -ErrorAction SilentlyContinue
try {
    npm run build:preview
} finally {
    Rename-Item -Path "c:\Users\anees\OneDrive\Desktop\email\.git_backup" -NewName ".git" -ErrorAction SilentlyContinue
}
