import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FileQuestion } from "lucide-react";
import Link from "next/link";

export const metadata = {
  title: "Page Not Found | Inventory System",
  description: "The page you're looking for doesn't exist.",
};

/** Links to `/`, which sends signed-in users to their home route and others to login. */
export default function NotFound() {
  return (
    <div className="w-full min-h-full flex items-center justify-center p-6">
      <Card className="max-w-md w-full shadow-xl">
        <CardHeader className="text-center">
          <div className="mx-auto w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-2">
            <FileQuestion className="h-6 w-6 text-muted-foreground" />
          </div>
          <CardTitle className="text-xl">Page not found</CardTitle>
          <CardDescription className="text-sm">
            The page you&apos;re looking for doesn&apos;t exist or has been
            moved.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center pt-2">
          <Link href="/" className={buttonVariants()}>
            Go to my home page
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
