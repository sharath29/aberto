import { SignUp } from "@clerk/nextjs";
import { BrandLockup } from "@/components/ui/BrandLogo";

export default function SignUpPage() {
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="flex flex-col items-center gap-8">
        <BrandLockup size="lg" />
        <SignUp />
      </div>
    </main>
  );
}
