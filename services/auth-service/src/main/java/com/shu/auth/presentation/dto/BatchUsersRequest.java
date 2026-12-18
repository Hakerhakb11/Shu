package com.shu.auth.presentation.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

public record BatchUsersRequest(
        @NotNull @Size(max = 100) List<UUID> userIds) {
}
