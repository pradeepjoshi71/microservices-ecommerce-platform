variable "bucket_name" {
  type        = string
  description = "S3 bucket name for product media."
}

variable "price_class" {
  type        = string
  description = "CloudFront price class."
  default     = "PriceClass_100"
}

variable "cors_allowed_origins" {
  type        = list(string)
  description = "Origins allowed to use pre-signed media uploads."
  default     = ["https://shop.example.com"]
}

variable "tags" {
  type        = map(string)
  description = "Additional tags."
  default     = {}
}
