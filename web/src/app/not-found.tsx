import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-background vault-grid-bg flex flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-8">
        <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
          <BrandMark />
          <span className="text-[15px]">DropVault</span>
        </Link>
        <ThemeToggle showLabel />
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <div className="surface-card w-full max-w-md space-y-5 p-7 text-center">
          <p className="font-mono text-5xl font-semibold tracking-tight text-primary tabular-nums">
            404
          </p>
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold tracking-tight">Страница не найдена</h1>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Ссылка могла устареть, быть удалена или содержать опечатку. Проверьте адрес или вернитесь в свой Vault.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
            <Link href="/" className="w-full sm:w-auto">
              <Button className="w-full sm:w-auto">Вернуться в Vault</Button>
            </Link>
            <Link href="/login" className="w-full sm:w-auto">
              <Button variant="outline" className="w-full sm:w-auto">
                Войти
              </Button>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
