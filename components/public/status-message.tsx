export function StatusMessage({ success, error }: { success?: string; error?: string }) {
  if (!success && !error) return null;

  return (
    <div className={success ? "rounded-lg border bg-sage-100 p-4" : "rounded-lg border bg-red-50 p-4"}>
      <p className="text-base leading-7 md:text-sm md:leading-6">
        {success ??
          (error === "rate-limit"
            ? "Kısa süre içinde çok fazla deneme yapıldı. Lütfen biraz sonra tekrar deneyin."
            : "Bilgiler doğrulanamadı. Lütfen zorunlu alanları kontrol edin.")}
      </p>
    </div>
  );
}
