import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-[13px] font-medium whitespace-nowrap transition-[transform,box-shadow,background-color,border-color,color] duration-150 outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          'sentry-chonk-primary bg-primary text-primary-foreground hover:bg-primary/90',
        outline:
          'sentry-chonk-secondary border-input bg-background text-foreground hover:bg-card dark:bg-card dark:hover:bg-accent/70',
        secondary:
          'border-border bg-secondary text-secondary-foreground hover:bg-accent',
        ghost:
          'hover:bg-accent/70 hover:text-foreground',
        destructive:
          'sentry-chonk-danger bg-destructive text-destructive-foreground hover:bg-destructive/90',
        'destructive-soft':
          'border-destructive/30 bg-[var(--scraps-badge-danger-bg)] text-danger-content hover:bg-destructive/20',
        link: 'text-info underline-offset-4 hover:underline'
      },
      size: {
        default: 'h-8 gap-1.5 px-3',
        xs: "h-6 gap-1 rounded px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1.5 rounded-md px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-9 gap-2 px-3.5 text-sm',
        icon: 'size-8',
        'icon-xs': "size-6 rounded [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': "size-7 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
        'icon-lg': 'size-9'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot='button'
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
