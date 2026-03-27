output "vpc_id" {
  value = module.vpc.vpc_id
}

output "public_subnet_ids" {
  value = module.vpc.public_subnet_ids
}

output "private_subnet_ids" {
  value = module.vpc.private_subnet_ids
}

output "eks_cluster_name" {
  value = module.eks.cluster_name
}

output "eks_cluster_endpoint" {
  value = module.eks.cluster_endpoint
}

output "ecr_repository_urls" {
  value = module.ecr.repository_urls
}

output "artifact_bucket_name" {
  value = module.s3.bucket_name
}

output "github_actions_role_arn" {
  value = module.iam.github_actions_role_arn
}

output "media_bucket_name" {
  value = var.enable_media_delivery ? module.media_delivery[0].bucket_name : null
}

output "media_cloudfront_domain_name" {
  value = var.enable_media_delivery ? module.media_delivery[0].cloudfront_domain_name : null
}
