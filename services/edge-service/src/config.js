import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(8080),
    SERVICE_NAME: z.string().default("edge-service"),
    REDIS_URL: z.string().min(1).default("redis://redis:6379"),
    AUTH_SERVICE_URL: z.string().url(),
    PRODUCT_SERVICE_URL: z.string().url(),
    CART_SERVICE_URL: z.string().url(),
    ORDER_SERVICE_URL: z.string().url(),
    INVENTORY_SERVICE_URL: z.string().url(),
    NOTIFICATION_SERVICE_URL: z.string().url().default("http://notification-service:4007"),
    USER_SERVICE_URL: z.string().url().default("http://user-service:4010"),
    CATEGORY_SERVICE_URL: z.string().url().default("http://category-service:4011"),
    SELLER_SERVICE_URL: z.string().url().default("http://seller-service:4012"),
    PRICING_SERVICE_URL: z.string().url().default("http://pricing-service:4013"),
    TAX_SERVICE_URL: z.string().url().default("http://tax-service:4014"),
    COUPON_SERVICE_URL: z.string().url().default("http://coupon-service:4015"),
    WALLET_SERVICE_URL: z.string().url().default("http://wallet-service:4016"),
    COMMISSION_SERVICE_URL: z.string().url().default("http://commission-service:4017"),
    WISHLIST_SERVICE_URL: z.string().url().default("http://wishlist-service:4018"),
    REVIEW_SERVICE_URL: z.string().url().default("http://review-service:4019"),
    LOYALTY_SERVICE_URL: z.string().url().default("http://loyalty-service:4020"),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().default(120)
  })
);
