import { cva } from "class-variance-authority";

export const buttonVariants = cva(
  "inline-flex items-center justify-center rounded-md text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
  {
    variants: {
      variant: {
        default: "bg-primary px-4 py-2.5 text-primary-foreground",
        outline: "border border-current px-4 py-2.5 text-primary",
      },
    },
    defaultVariants: { variant: "default" },
  },
);
