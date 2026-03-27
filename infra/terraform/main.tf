locals {
  name_prefix = "${var.project_name}-${var.environment}"
  ecr_repositories = [
    "frontend",
    "edge-service",
    "auth-service",
    "product-service",
    "cart-service",
    "order-service",
    "inventory-service",
    "payment-service",
    "notification-service"
  ]
}

data "aws_caller_identity" "current" {}

module "vpc" {
  source = "./modules/vpc"

  name_prefix          = local.name_prefix
  vpc_cidr             = var.vpc_cidr
  availability_zones   = var.availability_zones
  public_subnet_cidrs  = var.public_subnet_cidrs
  private_subnet_cidrs = var.private_subnet_cidrs
  enable_nat_gateway   = var.enable_nat_gateway
}

module "iam" {
  source = "./modules/iam"

  name_prefix          = local.name_prefix
  aws_region           = var.aws_region
  aws_account_id       = data.aws_caller_identity.current.account_id
  github_repository    = var.github_repository
  ecr_repository_names = local.ecr_repositories
}

module "ecr" {
  source = "./modules/ecr"

  name_prefix       = local.name_prefix
  repository_names  = local.ecr_repositories
  image_scan_on_push = true
}

module "s3" {
  source = "./modules/s3"

  bucket_name = "${local.name_prefix}-artifacts"
}

module "media_delivery" {
  count  = var.enable_media_delivery ? 1 : 0
  source = "./modules/media_delivery"

  bucket_name          = "${local.name_prefix}-product-media"
  price_class          = var.media_price_class
  cors_allowed_origins = var.media_cors_allowed_origins
  tags                 = var.tags
}

module "eks" {
  source = "./modules/eks"

  name_prefix         = local.name_prefix
  cluster_version     = var.cluster_version
  cluster_role_arn    = module.iam.eks_cluster_role_arn
  node_role_arn       = module.iam.eks_node_role_arn
  vpc_id              = module.vpc.vpc_id
  cluster_subnet_ids  = concat(module.vpc.public_subnet_ids, module.vpc.private_subnet_ids)
  node_subnet_ids     = var.use_private_nodes ? module.vpc.private_subnet_ids : module.vpc.public_subnet_ids
  node_instance_types = var.node_instance_types
  node_desired_size   = var.node_desired_size
  node_min_size       = var.node_min_size
  node_max_size       = var.node_max_size
}
