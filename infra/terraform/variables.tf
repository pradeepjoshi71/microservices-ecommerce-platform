variable "project_name" {
  type        = string
  description = "Project name prefix for infrastructure resources."
}

variable "environment" {
  type        = string
  description = "Deployment environment name."
}

variable "aws_region" {
  type        = string
  description = "AWS region."
}

variable "vpc_cidr" {
  type        = string
  description = "Primary CIDR for the VPC."
}

variable "availability_zones" {
  type        = list(string)
  description = "List of availability zones."
}

variable "public_subnet_cidrs" {
  type        = list(string)
  description = "Public subnet CIDR blocks."
}

variable "private_subnet_cidrs" {
  type        = list(string)
  description = "Private subnet CIDR blocks."
}

variable "enable_nat_gateway" {
  type        = bool
  description = "Whether to provision a single NAT gateway."
  default     = false
}

variable "cluster_version" {
  type        = string
  description = "EKS cluster version."
  default     = "1.30"
}

variable "node_instance_types" {
  type        = list(string)
  description = "Managed node group instance types."
}

variable "node_desired_size" {
  type        = number
  description = "Desired node group size."
}

variable "node_min_size" {
  type        = number
  description = "Minimum node group size."
}

variable "node_max_size" {
  type        = number
  description = "Maximum node group size."
}

variable "use_private_nodes" {
  type        = bool
  description = "Run worker nodes in private subnets when true."
  default     = false
}

variable "github_repository" {
  type        = string
  description = "GitHub repository in owner/name format for OIDC deployment role."
}

variable "enable_media_delivery" {
  type        = bool
  description = "Provision an S3 plus CloudFront stack for product media delivery."
  default     = false
}

variable "media_price_class" {
  type        = string
  description = "CloudFront price class for product media delivery."
  default     = "PriceClass_100"
}

variable "media_cors_allowed_origins" {
  type        = list(string)
  description = "Origins allowed to request direct media uploads."
  default     = ["https://shop.example.com"]
}

variable "tags" {
  type        = map(string)
  description = "Additional tags."
  default     = {}
}
