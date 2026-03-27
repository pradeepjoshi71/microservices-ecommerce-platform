variable "name_prefix" {
  type = string
}

variable "aws_region" {
  type = string
}

variable "aws_account_id" {
  type = string
}

variable "github_repository" {
  type = string
}

variable "ecr_repository_names" {
  type = list(string)
}
